// Dynamic instrument catalogue.
// Built-in static catalogue (shared/pairs.js) is always available. When the
// network allows, live listings are discovered from Kraken and OKX and coin
// metadata / reference prices are loaded from CoinGecko. The merged catalogue
// never invents symbols: every extra symbol comes from a real provider response.
//
// IMPORTANT: reference snapshots (prices/volume) are labelled as such. All
// analysis candles remain synthetic DEMO data until a live candle feed is
// connected. Nothing here is trading advice or trade execution.

import {
  staticInstruments,
  EXCHANGES,
  CATALOG_CATEGORIES,
  CURRENCY_NAMES,
  cryptoDigits,
} from '../shared/pairs.js';

const TTL_MS = 30 * 60 * 1000;
const FAILURE_RETRY_MS = 2 * 60 * 1000;
const FETCH_TIMEOUT_MS = 6000;
const NEW_LISTING_DAYS = 180;

const FIAT = new Set([
  'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'AUD', 'NZD', 'CAD', 'SEK', 'NOK', 'DKK',
  'PLN', 'HUF', 'CZK', 'TRY', 'ZAR', 'MXN', 'SGD', 'HKD', 'CNH', 'THB', 'INR',
  'BRL', 'KRW', 'TWD', 'ILS', 'RON', 'SAR', 'AED', 'IDR', 'PHP', 'MYR', 'CLP',
  'COP', 'ARS', 'EGP', 'NGN', 'PKR',
]);

const USDLIKE = new Set(['USD', 'USDT', 'USDC']);

const STABLE_BASES = new Set([
  'USDT', 'USDC', 'DAI', 'TUSD', 'USDP', 'FDUSD', 'EURT', 'EURC', 'PYUSD',
  'USDD', 'USD1', 'USDE', 'USDS', 'USTC', 'BUSD', 'GUSD', 'USDB', 'RLUSD',
]);

const ASSET_ALIASES = {
  XBT: 'BTC',
  XDG: 'DOGE',
  XETH: 'ETH',
  XXRP: 'XRP',
  XXLM: 'XLM',
  XXMR: 'XMR',
  XLTC: 'LTC',
  XZEC: 'ZEC',
  XREP: 'REP',
  XETC: 'ETC',
};

/** Normalises exchange asset codes (e.g. Kraken XXBT / ZUSD / XDG). */
export function cleanAsset(code) {
  let c = String(code || '').toUpperCase().trim();
  if (!c) return '';
  if (ASSET_ALIASES[c]) return ASSET_ALIASES[c];
  if (c.startsWith('X') || c.startsWith('Z')) {
    const stripped = c.slice(1);
    if (stripped.length >= 2) return ASSET_ALIASES[stripped] || stripped;
  }
  return c;
}

function canonQuote(quote) {
  const u = String(quote || '').toUpperCase().trim();
  return USDLIKE.has(u) ? 'USD' : u;
}

function looksLikeTicker(symbol) {
  return /^[A-Z0-9]{1,15}$/.test(symbol) && symbol.length >= 2;
}

// ---------------------------------------------------------------------------
// Provider normalisers (pure – exported for tests)
// ---------------------------------------------------------------------------

export function normalizeKraken(rawPairs, rawTickers) {
  const listings = [];
  if (!rawPairs || typeof rawPairs !== 'object') return listings;
  const tick = rawTickers && typeof rawTickers === 'object' ? rawTickers : {};
  for (const [key, p] of Object.entries(rawPairs)) {
    if (!p || typeof p !== 'object') continue;
    if (p.status && p.status !== 'online') continue;
    const ws = String(p.wsname || p.altname || '');
    const parts = ws.split('/');
    if (parts.length !== 2) continue;
    const base = cleanAsset(parts[0]);
    const rawQuote = cleanAsset(parts[1]);
    if (!looksLikeTicker(base) || !looksLikeTicker(rawQuote) || base === rawQuote) continue;
    if (FIAT.has(base) || STABLE_BASES.has(base)) continue; // crypto instruments only
    if (FIAT.has(rawQuote) && !['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF'].includes(rawQuote)) continue;
    const quote = canonQuote(rawQuote);
    const symbol = `${base}/${quote}`;

    const t = tick[key] || tick[p.altname] || tick[ws.replace('/', '')];
    let price = null;
    let vol24hUsd = null;
    if (t && typeof t === 'object') {
      const last = Number(Array.isArray(t.c) ? t.c[0] : t.c);
      if (Number.isFinite(last) && last > 0) price = last;
      const baseVol = Number(Array.isArray(t.v) ? t.v[1] : null);
      if (price && Number.isFinite(baseVol) && baseVol > 0 && quote === 'USD') {
        vol24hUsd = price * baseVol;
      }
    }
    listings.push({
      exchange: 'kraken',
      marketSymbol: `${base}/${rawQuote}`,
      symbol,
      base,
      quote,
      rawQuote,
      price,
      vol24hUsd,
      listedAt: null,
    });
  }
  return listings;
}

export function normalizeOkx(rawInstruments, rawTickers) {
  const listings = [];
  if (!Array.isArray(rawInstruments)) return listings;
  const tickMap = new Map();
  if (Array.isArray(rawTickers)) {
    for (const t of rawTickers) {
      if (t && t.instId) tickMap.set(String(t.instId), t);
    }
  }
  for (const it of rawInstruments) {
    if (!it || typeof it !== 'object') continue;
    if (it.state && it.state !== 'live') continue;
    const base = cleanAsset(it.baseCcy);
    const rawQuote = cleanAsset(it.quoteCcy);
    if (!looksLikeTicker(base) || !looksLikeTicker(rawQuote) || base === rawQuote) continue;
    if (FIAT.has(base) || STABLE_BASES.has(base)) continue;
    const quote = canonQuote(rawQuote);
    const tick = tickMap.get(String(it.instId));
    let price = null;
    let vol24hUsd = null;
    if (tick) {
      const last = Number(tick.last);
      if (Number.isFinite(last) && last > 0) price = last;
      const volCcy = Number(tick.volCcy24h);
      if (price && Number.isFinite(volCcy) && volCcy > 0 && quote === 'USD') vol24hUsd = volCcy;
    }
    const lt = Number(it.listTime);
    const listedAt = Number.isFinite(lt) && lt > 0 ? new Date(lt).toISOString() : null;
    listings.push({
      exchange: 'okx',
      marketSymbol: String(it.instId || `${base}-${rawQuote}`).replace('-', '/'),
      symbol: `${base}/${quote}`,
      base,
      quote,
      rawQuote,
      price,
      vol24hUsd,
      listedAt,
    });
  }
  return listings;
}

export function normalizeCoinGecko(rows) {
  const out = [];
  if (!Array.isArray(rows)) return out;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const symbol = String(row.symbol || '').toUpperCase().trim();
    const price = Number(row.current_price);
    if (!looksLikeTicker(symbol) || STABLE_BASES.has(symbol)) continue;
    if (!Number.isFinite(price) || price <= 0) continue;
    const vol = Number(row.total_volume);
    const rank = Number.isFinite(Number(row.market_cap_rank)) && Number(row.market_cap_rank) > 0 ? Number(row.market_cap_rank) : null;
    out.push({
      id: String(row.id || symbol.toLowerCase()),
      symbol,
      name: String(row.name || symbol),
      price,
      vol: Number.isFinite(vol) && vol > 0 ? vol : null,
      rank,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Catalogue builder (pure)
// ---------------------------------------------------------------------------

const SOURCE_LABELS = {
  'demo-reference': 'built-in DEMO reference price',
  'kraken-snapshot': 'Kraken reference snapshot',
  'okx-snapshot': 'OKX reference snapshot',
  'coingecko-snapshot': 'CoinGecko reference snapshot',
  none: 'no price reference available',
};

function liquidityFromVolume(vol) {
  if (!Number.isFinite(vol) || vol <= 0) return null;
  if (vol >= 100_000_000) return 'high';
  if (vol >= 5_000_000) return 'medium';
  return 'low';
}

function listingPreference(l) {
  if (l.rawQuote === 'USD') return 0;
  if (l.rawQuote === 'USDT') return 1;
  if (l.rawQuote === 'USDC') return 2;
  return 3;
}

export function pickListing(instrument, exchangeId) {
  if (!instrument) return null;
  const all = Array.isArray(instrument.exchangeListings) ? instrument.exchangeListings : [];
  const wanted = exchangeId ? String(exchangeId).trim().toLowerCase() : '';
  const rows = wanted ? all.filter((l) => String(l.exchange).toLowerCase() === wanted) : all;
  if (!rows.length) return null;
  return [...rows].sort(
    (a, b) => listingPreference(a) - listingPreference(b) || String(a.marketSymbol).localeCompare(String(b.marketSymbol))
  )[0];
}

// Case-insensitive canonical exchange resolver shared by the API routes. The
// picker/UI may send 'OKX' while catalogue ids are lowercase, so match on
// lowercase and return the canonical id stored on the instrument.
export function resolveExchangeForInstrument(instrument, exchangeRaw) {
  const list = Array.isArray(instrument?.exchanges) ? instrument.exchanges : [];
  if (!instrument || instrument.market !== 'crypto' || list.length === 0) {
    return { exchange: null, valid: true, available: [] };
  }
  const wanted = String(exchangeRaw || '').trim().toLowerCase();
  if (!wanted) {
    const primaryWanted = String(instrument.primaryExchange || '').trim().toLowerCase();
    const primary = list.find((id) => String(id).toLowerCase() === primaryWanted);
    return { exchange: primary || list[0] || null, valid: true, available: list };
  }
  const match = list.find((id) => String(id).toLowerCase() === wanted);
  if (!match) return { exchange: null, valid: false, available: list };
  return { exchange: match, valid: true, available: list };
}

export function buildCatalog({
  staticList = staticInstruments(),
  krakenListings = [],
  okxListings = [],
  coingecko = [],
  exchangeStatus = [],
  providerStatuses = [],
  now = Date.now(),
} = {}) {
  const map = new Map();
  const staticSymbols = new Set();
  for (const p of staticList) {
    const record = {
      ...p,
      exchanges: [...(p.exchanges || [])],
      exchangeListings: [...(p.exchangeListings || [])],
      sources: [...(p.sources || ['static-catalog'])],
    };
    map.set(record.symbol, record);
    staticSymbols.add(record.symbol);
  }
  const staticCount = map.size;

  const applyListing = (listing) => {
    const symbol = listing.symbol || `${listing.base}/${listing.quote}`;
    let inst = map.get(symbol);
    if (!inst) {
      const d = cryptoDigits(listing.price || 0);
      inst = {
        symbol,
        base: listing.base,
        quote: listing.quote,
        name: `${listing.base} / ${CURRENCY_NAMES[listing.quote] || listing.quote}`,
        market: 'crypto',
        group: 'crypto',
        category: 'crypto-smallcap',
        digits: d.digits,
        pipSize: d.pipSize,
        demoBase: listing.price ?? null,
        referencePrice: null,
        referenceSource: 'none',
        exchanges: [],
        exchangeListings: [],
        primaryExchange: null,
        liquidity: 'unknown',
        liquidityBasis: 'unknown',
        vol24hUsd: null,
        dataStatus: 'unavailable',
        liveDataAvailable: false,
        dataWarning: null,
        sources: ['exchange-discovery'],
        listedAt: null,
        rank: null,
      };
      map.set(symbol, inst);
    }
    if (inst.market !== 'crypto') return; // an exchange listing cannot alter an FX pair
    const entry = {
      exchange: listing.exchange,
      marketSymbol: listing.marketSymbol,
      price: listing.price ?? null,
      vol24hUsd: listing.vol24hUsd ?? null,
      listedAt: listing.listedAt ?? null,
      rawQuote: listing.rawQuote ?? inst.quote,
    };
    inst.exchangeListings.push(entry);
    if (!inst.exchanges.includes(listing.exchange)) inst.exchanges.push(listing.exchange);
    if (!inst.primaryExchange) inst.primaryExchange = listing.exchange;
    if (!inst.sources.includes(listing.exchange)) inst.sources.push(listing.exchange);
    if (Number.isFinite(listing.price) && listing.price > 0) {
      inst.referencePrice = listing.price;
      inst.referenceSource = `${listing.exchange}-snapshot`;
      if (inst.demoBase == null) inst.demoBase = listing.price;
      if (inst.dataStatus === 'unavailable' && inst.demoBase != null) inst.dataStatus = 'demo-analysis';
    }
    if (Number.isFinite(listing.vol24hUsd) && listing.vol24hUsd > 0) {
      inst.vol24hUsd = Math.max(inst.vol24hUsd ?? 0, listing.vol24hUsd);
    }
    if (listing.listedAt && (!inst.listedAt || listing.listedAt > inst.listedAt)) inst.listedAt = listing.listedAt;
  };

  for (const l of [...krakenListings, ...okxListings]) applyListing(l);

  // CoinGecko: enriches existing coins with names/rank/reference snapshot and
  // adds coins that exchanges did not return (real CoinGecko symbols only).
  const cgSeen = new Set();
  const sortedCg = [...coingecko].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
  for (const row of sortedCg) {
    const sym = `${row.symbol}/USD`;
    if (cgSeen.has(sym)) continue;
    cgSeen.add(sym);
    let inst = map.get(sym);
    if (inst && inst.market === 'crypto') {
      if (!inst.sources.includes('coingecko')) inst.sources.push('coingecko');
      if (row.rank) inst.rank = row.rank;
      if (inst.vol24hUsd == null && row.vol) inst.vol24hUsd = row.vol;
      if (!staticSymbols.has(sym)) {
        inst.name = `${row.name} / US Dollar`;
        inst.cgId = row.id;
      }
      if (Number.isFinite(row.price) && row.price > 0) {
        if (inst.referenceSource === 'none' || inst.referenceSource === 'demo-reference') {
          inst.referencePrice = row.price;
          inst.referenceSource = 'coingecko-snapshot';
          if (inst.demoBase == null) inst.demoBase = row.price;
          inst.dataStatus = 'demo-analysis';
        } else if (inst.referencePrice == null) {
          inst.referencePrice = row.price;
          inst.referenceSource = 'coingecko-snapshot';
        }
      }
    } else if (!inst) {
      const d = cryptoDigits(row.price);
      const liq = liquidityFromVolume(row.vol);
      inst = {
        symbol: sym,
        base: row.symbol,
        quote: 'USD',
        name: `${row.name} / US Dollar`,
        market: 'crypto',
        group: 'crypto',
        category: 'crypto-smallcap',
        digits: d.digits,
        pipSize: d.pipSize,
        demoBase: row.price,
        referencePrice: row.price,
        referenceSource: 'coingecko-snapshot',
        exchanges: [],
        exchangeListings: [],
        primaryExchange: null,
        liquidity: liq || 'unknown',
        liquidityBasis: liq ? 'provider-volume-24h' : 'unknown',
        vol24hUsd: row.vol ?? null,
        dataStatus: 'demo-analysis',
        liveDataAvailable: false,
        dataWarning: 'Reference price is a CoinGecko snapshot. No exchange listing is connected — analysis uses DEMO candles anchored to this snapshot.',
        sources: ['coingecko-discovery'],
        listedAt: null,
        rank: row.rank,
        cgId: row.id,
      };
      map.set(sym, inst);
    }
  }

  const nowMs = typeof now === 'number' ? now : Date.parse(now);
  const newMs = NEW_LISTING_DAYS * 24 * 60 * 60 * 1000;

  for (const inst of map.values()) {
    if (inst.market !== 'crypto') continue;
    const listedMs = inst.listedAt ? Date.parse(inst.listedAt) : NaN;
    const isNew = Number.isFinite(listedMs) && nowMs - listedMs >= 0 && nowMs - listedMs <= newMs;
    if (isNew) {
      inst.category = 'crypto-new';
    } else if (inst.rank) {
      inst.category = inst.rank <= 20 ? 'crypto-major' : inst.rank <= 250 ? 'crypto-altcoin' : 'crypto-smallcap';
    } else if (!staticSymbols.has(inst.symbol)) {
      inst.category = 'crypto-smallcap';
    }

    const liq = liquidityFromVolume(inst.vol24hUsd);
    if (liq) {
      inst.liquidity = liq;
      inst.liquidityBasis = 'provider-volume-24h';
    } else if (inst.liquidityBasis !== 'static-guidance') {
      inst.liquidity = 'unknown';
      inst.liquidityBasis = 'unknown';
    }

    if (inst.dataStatus === 'unavailable' || inst.demoBase == null) {
      inst.dataStatus = 'unavailable';
      inst.demoBase = null;
      inst.dataWarning =
        inst.market === 'crypto'
          ? 'Listed on an exchange, but no price snapshot is available right now. DEMO analysis is unavailable for this instrument.'
          : null;
    } else {
      inst.dataWarning = inst.dataWarning || null;
    }

    // Keep the exchange listing list compact: unique per exchange + market symbol.
    const seen = new Set();
    inst.exchangeListings = inst.exchangeListings.filter((l) => {
      const k = `${l.exchange}|${l.marketSymbol}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    inst.exchanges = [...new Set(inst.exchanges)];
  }

  const categoryOrder = new Map(CATALOG_CATEGORIES.map((c, i) => [c.id, i]));
  const instruments = [...map.values()].sort((a, b) => {
    const ca = categoryOrder.get(a.category) ?? 99;
    const cb = categoryOrder.get(b.category) ?? 99;
    if (ca !== cb) return ca - cb;
    if (a.market === 'crypto') {
      const ra = a.rank ?? Number.MAX_SAFE_INTEGER;
      const rb = b.rank ?? Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      const va = a.vol24hUsd ?? -1;
      const vb = b.vol24hUsd ?? -1;
      if (va !== vb) return vb - va;
    }
    return a.symbol.localeCompare(b.symbol);
  });

  const categoryCounts = new Map();
  for (const inst of instruments) categoryCounts.set(inst.category, (categoryCounts.get(inst.category) || 0) + 1);

  const connectedExchanges = exchangeStatus.filter((e) => e.connected).length;

  return {
    source: connectedExchanges > 0 ? 'static-catalog+live-discovery' : 'static-catalog',
    generatedAt: new Date(nowMs).toISOString(),
    liveDataConnected: false,
    staticCount,
    dynamicCount: instruments.length - [...instruments].filter((i) => staticSymbols.has(i.symbol)).length,
    total: instruments.length,
    categories: CATALOG_CATEGORIES.map((c) => ({ ...c, count: categoryCounts.get(c.id) || 0 })),
    exchanges: exchangeStatus,
    providers: providerStatuses,
    instruments,
  };
}

// ---------------------------------------------------------------------------
// Network discovery
// ---------------------------------------------------------------------------

async function fetchJson(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'rm-trading-ai-analyst/1.0' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchKraken() {
  const [pairsRes, tickRes] = await Promise.allSettled([
    fetchJson('https://api.kraken.com/0/public/AssetPairs'),
    fetchJson('https://api.kraken.com/0/public/Ticker'),
  ]);
  if (pairsRes.status === 'rejected') throw new Error(`Kraken listings unavailable: ${pairsRes.reason?.message || pairsRes.reason}`);
  const rawPairs = pairsRes.value?.result;
  if (!rawPairs || typeof rawPairs !== 'object') throw new Error('Kraken returned an unexpected payload');
  const rawTickers = tickRes.status === 'fulfilled' ? tickRes.value?.result : null;
  const partialError = tickRes.status === 'rejected' ? `Ticker snapshot unavailable: ${tickRes.reason?.message || tickRes.reason}` : null;
  const listings = normalizeKraken(rawPairs, rawTickers);
  return { listings, partialError };
}

async function fetchOkx() {
  const [instRes, tickRes] = await Promise.allSettled([
    fetchJson('https://www.okx.com/api/v5/public/instruments?instType=SPOT'),
    fetchJson('https://www.okx.com/api/v5/market/tickers?instType=SPOT'),
  ]);
  if (instRes.status === 'rejected') throw new Error(`OKX listings unavailable: ${instRes.reason?.message || instRes.reason}`);
  const body = instRes.value;
  if (!body || body.code !== '0' || !Array.isArray(body.data)) throw new Error('OKX returned an unexpected payload');
  const tickers = tickRes.status === 'fulfilled' && tickRes.value?.code === '0' ? tickRes.value.data : null;
  const partialError = tickRes.status === 'rejected' || !tickers ? 'Ticker snapshot unavailable' : null;
  const listings = normalizeOkx(body.data, tickers);
  return { listings, partialError };
}

async function fetchCoinGecko() {
  const urls = [1, 2].map(
    (page) =>
      `https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=${page}&sparkline=false`
  );
  const results = await Promise.allSettled(urls.map((u) => fetchJson(u)));
  const rows = [];
  let firstError = null;
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) rows.push(...r.value);
    else if (!firstError) firstError = r.reason?.message || 'request failed';
  }
  if (!rows.length) throw new Error(`CoinGecko metadata unavailable: ${firstError || 'no data'}`);
  const partialError = firstError ? `Some pages failed: ${firstError}` : null;
  return { rows: normalizeCoinGecko(rows), partialError };
}

function exchangeStatus(id, name, outcome, listingCount) {
  const base = { id, name, fetchedAt: new Date().toISOString() };
  if (outcome.status === 'fulfilled') {
    const listings = outcome.value.listings || [];
    const instruments = new Set(listings.map((l) => l.symbol));
    return {
      ...base,
      connected: true,
      listings: listingCount ?? listings.length,
      instruments: instruments.size,
      error: outcome.value.partialError || null,
    };
  }
  return {
    ...base,
    connected: false,
    listings: 0,
    instruments: 0,
    error: String(outcome.reason?.message || outcome.reason || 'Unavailable'),
  };
}

let cache = { catalog: null, fetchedAt: 0 };
let refreshPromise = null;

export async function refreshCatalog() {
  const [krakenRes, okxRes, cgRes] = await Promise.allSettled([fetchKraken(), fetchOkx(), fetchCoinGecko()]);
  const krakenListings = krakenRes.status === 'fulfilled' ? krakenRes.value.listings : [];
  const okxListings = okxRes.status === 'fulfilled' ? okxRes.value.listings : [];
  const coingecko = cgRes.status === 'fulfilled' ? cgRes.value.rows : [];

  const exchangeStatuses = [
    exchangeStatus('kraken', 'Kraken', krakenRes),
    exchangeStatus('okx', 'OKX', okxRes),
  ];
  const providerStatuses = [
    {
      id: 'coingecko',
      name: 'CoinGecko',
      purpose: 'Coin names, market-cap ranks and reference price snapshots',
      connected: cgRes.status === 'fulfilled',
      error: cgRes.status === 'fulfilled' ? cgRes.value.partialError : String(cgRes.reason?.message || 'Unavailable'),
      rows: coingecko.length,
    },
  ];

  const catalog = buildCatalog({
    krakenListings,
    okxListings,
    coingecko,
    exchangeStatus: exchangeStatuses,
    providerStatuses,
  });

  const allFailed = krakenRes.status === 'rejected' && okxRes.status === 'rejected' && cgRes.status === 'rejected';
  cache = {
    catalog,
    fetchedAt: allFailed ? Date.now() - TTL_MS + FAILURE_RETRY_MS : Date.now(),
  };
  return catalog;
}

function staticOnlyCatalog(pending = true) {
  return buildCatalog({
    exchangeStatus: EXCHANGES.map((e) => ({
      id: e.id,
      name: e.name,
      connected: false,
      listings: 0,
      instruments: 0,
      error: pending ? 'Exchange discovery is still running — showing built-in catalogue.' : 'Exchange discovery unavailable.',
      fetchedAt: null,
    })),
    providerStatuses: [
      { id: 'coingecko', name: 'CoinGecko', purpose: 'Coin names, market-cap ranks and reference price snapshots', connected: false, error: pending ? 'Discovery still running.' : 'Unavailable', rows: 0 },
    ],
  });
}

export function getCatalogSync() {
  return cache.catalog || staticOnlyCatalog(false);
}

/**
 * Returns a fresh catalogue, waiting up to maxWaitMs for live discovery on a
 * cold cache. If the providers are slow/unreachable the static catalogue is
 * returned with explicit error statuses (never invented data).
 */
export async function getCatalog({ maxWaitMs = 8500, force = false } = {}) {
  const age = Date.now() - cache.fetchedAt;
  if (cache.catalog && age < TTL_MS && !force) return cache.catalog;

  if (!refreshPromise) {
    refreshPromise = refreshCatalog()
      .catch((err) => {
        console.error('[catalog-refresh]', err?.message || err);
        const fallback = staticOnlyCatalog(false);
        cache = { catalog: fallback, fetchedAt: Date.now() - TTL_MS + FAILURE_RETRY_MS };
        return fallback;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }

  if (cache.catalog) {
    // Stale catalogue exists: serve it immediately, refresh in the background.
    refreshPromise.catch(() => {});
    return cache.catalog;
  }

  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), maxWaitMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  const result = await Promise.race([refreshPromise, timeout]);
  if (timer) clearTimeout(timer);
  if (result) return result;
  return staticOnlyCatalog(true);
}

export async function resolveInstrument(symbol) {
  const sym = String(symbol || '').toUpperCase().trim();
  if (!sym) return null;
  const catalog = await getCatalog();
  const found = catalog.instruments.find((i) => i.symbol === sym);
  if (found) return found;
  // Unknown symbol: do not force a network refresh on every miss; check static.
  return staticInstruments().find((i) => i.symbol === sym) || null;
}

export function catalogMeta(catalog) {
  return {
    source: catalog.source,
    generatedAt: catalog.generatedAt,
    total: catalog.total,
    staticCount: catalog.staticCount,
    dynamicCount: catalog.dynamicCount,
    exchanges: catalog.exchanges.map((e) => ({
      id: e.id,
      name: e.name,
      connected: e.connected,
      listings: e.listings,
      instruments: e.instruments,
      error: e.error,
      fetchedAt: e.fetchedAt,
    })),
    providers: catalog.providers,
  };
}

export { SOURCE_LABELS };
