// Secure server-side Twelve Data adapter.
//
// Security and data-safety rules:
// - The API key is read only from process.env.TWELVE_DATA_API_KEY on the server.
// - The key is never logged, returned to clients, or embedded in responses.
// - Responses are only marked LIVE after strict validation: valid OHLC rows,
//   sufficient history, strictly increasing timestamps, and recent data.
// - Results are cached per symbol/timeframe/count and requests are coalesced
//   to respect provider credit limits. A conservative per-minute budget is
//   enforced before any network call; callers fall back to clearly labelled
//   DEMO data when the live provider cannot be used.

import { getActiveMarket, isActiveSymbol, normalizeSymbol } from '../shared/activeMarkets.js';

export const TWELVE_DATA_ENV_KEY = 'TWELVE_DATA_API_KEY';
export const TWELVE_DATA_BASE_URL = 'https://api.twelvedata.com';
export const DEFAULT_MAX_REQUESTS_PER_MINUTE = 8;

export const TWELVE_DATA_TIMEFRAME_MAP = Object.freeze({
  M1: '1min',
  M5: '5min',
  M15: '15min',
  M30: '30min',
  H1: '1h',
  H4: '4h',
  D1: '1day',
  W1: '1week',
});

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

// Staleness thresholds: latest candle must be recent for the timeframe.
// Weekends/holidays may legitimately make intraday series stale; in that case
// the response is rejected rather than presented as a live trading signal.
const STALE_AFTER_MS = Object.freeze({
  M1: 10 * MINUTE_MS,
  M5: 30 * MINUTE_MS,
  M15: 60 * MINUTE_MS,
  M30: 2 * HOUR_MS,
  H1: 6 * HOUR_MS,
  H4: 12 * HOUR_MS,
  D1: 3 * DAY_MS,
  W1: 10 * DAY_MS,
});

const CACHE_TTL_MS = Object.freeze({
  M1: 30 * 1000,
  M5: 60 * 1000,
  M15: 120 * 1000,
  M30: 180 * 1000,
  H1: 5 * MINUTE_MS,
  H4: 10 * MINUTE_MS,
  D1: 30 * MINUTE_MS,
  W1: 60 * MINUTE_MS,
});

const QUOTE_CACHE_TTL_MS = 30 * 1000;

// Provider requests are rounded up to shared buckets so the chart (320/420)
// and the multi-timeframe analysis (320) reuse one cached provider call per
// symbol/timeframe instead of consuming two credits for overlapping history.
// 320-candle analysis requests round up to the same 420 bucket as the chart.
export const CANDLE_COUNT_BUCKETS = Object.freeze([60, 120, 180, 240, 420, 600, 800, 1200]);

function bucketCandleCount(count) {
  return CANDLE_COUNT_BUCKETS.find((b) => b >= count) ?? 1200;
}

function trimCandleResult(result, count) {
  if (!result || !result.ok || !Array.isArray(result.candles)) return result;
  return { ...result, candles: result.candles.slice(-count) };
}

function sanitizeMessage(message, apiKey) {
  let text = String(message || 'Twelve Data request failed.');
  if (apiKey) text = text.split(apiKey).join('[redacted]');
  // Provider errors can include request URLs. Keep messages short and free of
  // query strings / keys.
  text = text.replace(/https?:\/\/\S+/g, '[provider-url]');
  return text.slice(0, 240);
}

function providerError(code, message, extra = {}) {
  return { ok: false, error: code, message, ...extra };
}

function parseDateMs(value) {
  const raw = String(value || '').trim();
  if (!raw) return NaN;
  // Twelve Data returns UTC timestamps such as "2026-12-27 14:00:00" or
  // "2026-12-27". Treat them as UTC explicitly.
  let iso = raw.replace(' ', 'T');
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) iso += 'T00:00:00Z';
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(iso)) iso += 'Z';
  return Date.parse(iso);
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return NaN;
  return Number(value);
}

export function validateTwelveDataValues(values, timeframe, nowMs, requestedCount) {
  if (!Array.isArray(values) || values.length === 0) {
    return providerError('invalid_provider_response', 'Twelve Data returned no candle values.');
  }

  // Require enough history for the technical engines. Small quote requests are
  // not passed through this function.
  const required = Math.min(Math.max(1, requestedCount), 200);
  if (values.length < required) {
    return providerError(
      'insufficient_history',
      `Twelve Data returned ${values.length} candles; at least ${required} are required for analysis.`,
      { received: values.length, required }
    );
  }

  const candles = [];
  let previousTime = -Infinity;
  for (let i = 0; i < values.length; i += 1) {
    const row = values[i];
    if (!row || typeof row !== 'object') {
      return providerError('invalid_candle', `Twelve Data candle at index ${i} is not an object.`);
    }
    const time = parseDateMs(row.datetime);
    const open = toNumber(row.open);
    const high = toNumber(row.high);
    const low = toNumber(row.low);
    const close = toNumber(row.close);
    const volumeRaw = toNumber(row.volume);
    if (!Number.isFinite(time) || time <= 0) {
      return providerError('invalid_candle', `Twelve Data candle at index ${i} has an invalid timestamp.`);
    }
    if (![open, high, low, close].every((n) => Number.isFinite(n) && n > 0)) {
      return providerError('invalid_candle', `Twelve Data candle at index ${i} has non-numeric or non-positive OHLC values.`);
    }
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) {
      return providerError('invalid_candle', `Twelve Data candle at index ${i} has inconsistent OHLC values.`);
    }
    if (time <= previousTime) {
      return providerError('invalid_candle', 'Twelve Data candles are duplicated or not in chronological order.');
    }
    previousTime = time;
    candles.push({
      time,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volumeRaw) && volumeRaw >= 0 ? volumeRaw : 0,
    });
  }

  const latest = candles[candles.length - 1];
  const staleAfter = STALE_AFTER_MS[timeframe] || 6 * HOUR_MS;
  const ageMs = nowMs - latest.time;
  if (ageMs > staleAfter) {
    return providerError(
      'stale_data',
      `Twelve Data latest ${timeframe} candle is ${Math.round(ageMs / MINUTE_MS)} minutes old; freshness limit is ${Math.round(staleAfter / MINUTE_MS)} minutes.`,
      { latestCandleAt: new Date(latest.time).toISOString(), ageMs, staleAfterMs: staleAfter }
    );
  }
  // A candle timestamp far in the future is also not trustworthy.
  if (ageMs < -2 * HOUR_MS) {
    return providerError('invalid_timestamp', 'Twelve Data returned a candle timestamp in the future.');
  }

  return {
    ok: true,
    candles,
    latestCandleAt: new Date(latest.time).toISOString(),
  };
}

export function createTwelveDataClient(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const now = options.now || (() => Date.now());

  const cache = new Map();
  const quoteCache = new Map();
  const inflight = new Map();
  const quoteInflight = new Map();
  const requestTimes = [];

  const state = {
    lastSuccessAt: null,
    lastQuoteSuccessAt: null,
    lastAttemptAt: null,
    lastError: null,
    lastErrorCode: null,
  };

  function getApiKey() {
    return String(env[TWELVE_DATA_ENV_KEY] || '').trim();
  }

  function configured() {
    return Boolean(getApiKey());
  }

  function maxPerMinute() {
    if (Number.isFinite(options.maxRequestsPerMinute) && options.maxRequestsPerMinute > 0) {
      return Math.floor(options.maxRequestsPerMinute);
    }
    const fromEnv = Number(env.TWELVE_DATA_MAX_REQUESTS_PER_MINUTE);
    if (Number.isFinite(fromEnv) && fromEnv > 0) return Math.max(1, Math.min(60, Math.floor(fromEnv)));
    return DEFAULT_MAX_REQUESTS_PER_MINUTE;
  }

  function status() {
    const isConfigured = configured();
    const verified = Boolean(isConfigured && state.lastSuccessAt);
    let statusId = 'not_configured';
    let detail = `Add ${TWELVE_DATA_ENV_KEY} on the server to enable Twelve Data. DEMO data is used until a validated live response succeeds.`;
    if (isConfigured && verified) {
      statusId = 'connected';
      detail = 'Twelve Data is configured and has returned validated live candles. Any stale or unavailable series falls back to clearly labelled DEMO data.';
    } else if (isConfigured && state.lastErrorCode) {
      statusId = 'configured_error';
      detail = `Twelve Data key is configured, but the latest request failed (${state.lastErrorCode}). DEMO data is used instead.`;
    } else if (isConfigured) {
      statusId = 'configured_unverified';
      detail = 'Twelve Data key is configured. LIVE data is shown only after a validated provider response is received; until then DEMO data is used.';
    }
    return {
      id: 'twelvedata',
      name: 'Twelve Data',
      envKey: TWELVE_DATA_ENV_KEY,
      assetClass: 'Forex / Metals',
      configured: isConfigured,
      adapterEnabled: true,
      connected: verified,
      verified,
      status: statusId,
      detail,
      lastSuccessAt: state.lastSuccessAt,
      lastError: state.lastError,
      lastErrorCode: state.lastErrorCode,
      maxRequestsPerMinute: maxPerMinute(),
      cacheEntries: cache.size,
    };
  }

  function pruneRequestWindow(at) {
    while (requestTimes.length > 0 && at - requestTimes[0] >= MINUTE_MS) requestTimes.shift();
  }

  function noteError(code, message) {
    state.lastAttemptAt = new Date(now()).toISOString();
    state.lastErrorCode = code;
    state.lastError = message;
  }

  async function providerGet(pathname, params) {
    const apiKey = getApiKey();
    if (!apiKey) {
      return providerError('missing_api_key', `Twelve Data is not configured on the server (${TWELVE_DATA_ENV_KEY} is missing).`);
    }
    if (typeof fetchImpl !== 'function') {
      return providerError('fetch_unavailable', 'Server fetch is unavailable for Twelve Data requests.');
    }

    const at = now();
    pruneRequestWindow(at);
    if (requestTimes.length >= maxPerMinute()) {
      return providerError(
        'credit_budget_exceeded',
        `Twelve Data request budget reached (${maxPerMinute()} requests per minute). Using cached or DEMO data instead.`
      );
    }

    const url = new URL(`${TWELVE_DATA_BASE_URL}${pathname}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    }
    url.searchParams.set('apikey', apiKey);
    url.searchParams.set('format', 'JSON');
    requestTimes.push(at);
    state.lastAttemptAt = new Date(at).toISOString();

    let res;
    try {
      res = await fetchImpl(url.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      const message = sanitizeMessage(err?.message || 'Network request failed.', apiKey);
      return providerError('network_error', message);
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      return providerError('invalid_provider_response', 'Twelve Data returned a non-JSON response.');
    }

    if (!res.ok) {
      const providerCode = Number(body?.code || res.status);
      const rawMessage = sanitizeMessage(body?.message || `Twelve Data HTTP ${res.status}`, apiKey);
      if (res.status === 429 || providerCode === 429) {
        // A provider 429 means the account's credit window is exhausted. Do
        // not hammer the endpoint; the per-minute budget plus cache suffice.
        return providerError('rate_limited', 'Twelve Data rate limit reached. Using cached or DEMO data instead.', { retryAfterSeconds: Number(res.headers?.get?.('retry-after')) || 60 });
      }
      if (res.status === 401 || res.status === 403 || providerCode === 401 || providerCode === 403) {
        return providerError('invalid_api_key', 'Twelve Data rejected the configured API key. Check the server environment variable.', { providerMessage: rawMessage });
      }
      return providerError('provider_http_error', rawMessage, { httpStatus: res.status });
    }

    if (body && typeof body === 'object' && String(body.status || '').toLowerCase() === 'error') {
      const providerCode = String(body.code || '').trim();
      const rawMessage = sanitizeMessage(body.message || 'Twelve Data reported an error.', apiKey);
      if (providerCode === '429') {
        return providerError('rate_limited', 'Twelve Data rate limit reached. Using cached or DEMO data instead.');
      }
      if (providerCode === '401' || providerCode === '403') {
        return providerError('invalid_api_key', 'Twelve Data rejected the configured API key. Check the server environment variable.', { providerMessage: rawMessage });
      }
      if (providerCode === '400' || /symbol/i.test(rawMessage)) {
        return providerError('symbol_unavailable', rawMessage, { providerCode });
      }
      return providerError('provider_error', rawMessage, { providerCode });
    }

    return { ok: true, body };
  }

  async function getCandles(symbolInput, timeframe, countInput = 420) {
    const symbol = normalizeSymbol(symbolInput);
    if (!isActiveSymbol(symbol)) {
      return providerError('market_not_active', 'Only EUR/USD, GBP/USD and XAU/USD are active markets.');
    }
    const interval = TWELVE_DATA_TIMEFRAME_MAP[timeframe];
    if (!interval) {
      return providerError('invalid_timeframe', 'Unsupported timeframe for Twelve Data.');
    }
    const count = Math.max(60, Math.min(1200, Math.floor(Number(countInput) || 420)));
    const bucket = bucketCandleCount(count);
    const market = getActiveMarket(symbol);
    const key = `${symbol}|${timeframe}|${bucket}`;
    const at = now();

    const cached = cache.get(key);
    if (cached && cached.expiresAt > at) return trimCandleResult(cached.result, count);

    const pending = inflight.get(key);
    if (pending) return pending.then((result) => trimCandleResult(result, count));

    const task = (async () => {
      const response = await providerGet('/time_series', {
        symbol: market.twelveDataSymbol,
        interval,
        outputsize: bucket,
        order: 'asc',
        timezone: 'UTC',
      });
      if (!response.ok) {
        noteError(response.error, response.message);
        return response;
      }
      const values = response.body?.values;
      const validation = validateTwelveDataValues(values, timeframe, now(), bucket);
      if (!validation.ok) {
        noteError(validation.error, validation.message);
        return validation;
      }
      const result = {
        ok: true,
        provider: 'twelve-data',
        symbol,
        providerSymbol: market.twelveDataSymbol,
        timeframe,
        source: 'LIVE',
        isLive: true,
        fetchedAt: new Date(now()).toISOString(),
        latestCandleAt: validation.latestCandleAt,
        candles: validation.candles,
      };
      state.lastSuccessAt = result.fetchedAt;
      state.lastError = null;
      state.lastErrorCode = null;
      cache.set(key, { expiresAt: now() + (CACHE_TTL_MS[timeframe] || 5 * MINUTE_MS), result });
      return result;
    })();

    inflight.set(key, task);
    try {
      const result = await task;
      return trimCandleResult(result, count);
    } finally {
      inflight.delete(key);
    }
  }

  async function getQuote(symbolInput) {
    const symbol = normalizeSymbol(symbolInput);
    if (!isActiveSymbol(symbol)) {
      return providerError('market_not_active', 'Only EUR/USD, GBP/USD and XAU/USD are active markets.');
    }
    const market = getActiveMarket(symbol);
    const at = now();
    const cached = quoteCache.get(symbol);
    if (cached && cached.expiresAt > at) return cached.result;

    const pending = quoteInflight.get(symbol);
    if (pending) return pending;

    const task = (async () => {
      const response = await providerGet('/quote', {
        symbol: market.twelveDataSymbol,
      });
      if (!response.ok) {
        noteError(response.error, response.message);
        return response;
      }
      const body = response.body || {};
      const close = toNumber(body.close ?? body.price);
      const open = toNumber(body.open ?? close);
      const high = toNumber(body.high ?? close);
      const low = toNumber(body.low ?? close);
      const previousClose = toNumber(body.previous_close);
      const timestampRaw = body.timestamp ?? body.datetime;
      let timestampMs = typeof timestampRaw === 'number' && Number.isFinite(timestampRaw)
        ? timestampRaw * 1000
        : parseDateMs(timestampRaw);
      if (!Number.isFinite(timestampMs)) timestampMs = now();
      const staleAfter = STALE_AFTER_MS.H1;
      if (now() - timestampMs > staleAfter) {
        const err = providerError('stale_data', `Twelve Data latest quote is older than ${Math.round(staleAfter / MINUTE_MS)} minutes.`);
        noteError(err.error, err.message);
        return err;
      }
      if (![close, open, high, low].every((n) => Number.isFinite(n) && n > 0)) {
        const err = providerError('invalid_candle', 'Twelve Data quote has invalid OHLC values.');
        noteError(err.error, err.message);
        return err;
      }
      const change = close - (Number.isFinite(previousClose) ? previousClose : open);
      const changePct = previousClose ? (change / previousClose) * 100 : open ? (change / open) * 100 : 0;
      const result = {
        ok: true,
        provider: 'twelve-data',
        symbol,
        source: 'LIVE',
        isLive: true,
        generatedAt: new Date(now()).toISOString(),
        last: close,
        open,
        high,
        low,
        change,
        changePct,
      };
      state.lastQuoteSuccessAt = result.generatedAt;
      state.lastSuccessAt = state.lastSuccessAt || result.generatedAt;
      quoteCache.set(symbol, { expiresAt: now() + QUOTE_CACHE_TTL_MS, result });
      return result;
    })();

    quoteInflight.set(symbol, task);
    try {
      return await task;
    } finally {
      quoteInflight.delete(symbol);
    }
  }

  function clearCaches() {
    cache.clear();
    quoteCache.clear();
  }

  return { getCandles, getQuote, status, configured, clearCaches };
}

export const twelveDataClient = createTwelveDataClient();

export function missingLiveKeyMessage() {
  return `Live Twelve Data candles are not connected because ${TWELVE_DATA_ENV_KEY} is not configured on the server. Showing clearly labelled DEMO data instead.`;
}
