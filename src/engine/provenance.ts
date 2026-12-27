// Shared candle-data provenance and validation.
//
// Every strategy result, multi-timeframe row and overall decision is stamped
// with the source of the candles it actually used. LIVE is only allowed when
// the payload explicitly says LIVE, carries a provider and isLive=true, and the
// candle series passes structural validation. If any required timeframe is
// DEMO or unavailable, the composite analysis is never labelled LIVE.

import type { Candle, TimeframeId } from './types';

export type DataSource = 'LIVE' | 'DEMO' | 'UNAVAILABLE';

export interface CandleProvenanceInput {
  source?: string | null;
  isLive?: boolean | null;
  provider?: string | null;
  latestCandleAt?: string | null;
  fetchedAt?: string | null;
  generatedAt?: string | null;
  fallback?: boolean | null;
  liveErrorCode?: string | null;
  errorCode?: string | null;
  note?: string | null;
}

export interface CandleProvenance {
  symbol: string;
  timeframe?: TimeframeId;
  source: 'LIVE' | 'DEMO';
  isLive: boolean;
  provider: string | null;
  latestCandleAt: string | null;
  fetchedAt: string | null;
  fallback: boolean;
  errorCode: string | null;
  note: string | null;
  candleCount: number;
  valid: boolean;
  validationError: string | null;
}

export interface StrategyProvenance {
  strategyId: string;
  number: number;
  name: string;
  timeframe: TimeframeId;
  source: DataSource;
  isLive: boolean;
  provider: string | null;
  latestCandleAt: string | null;
  candleCount: number;
  valid: boolean;
}

export interface CompositeProvenance {
  dataStatus: DataSource;
  liveReady: boolean;
  provider: string | null;
  latestCandleAt: string | null;
  requiredTimeframes: TimeframeId[];
  timeframes: Partial<Record<TimeframeId, CandleProvenance>>;
  missingTimeframes: TimeframeId[];
  demoTimeframes: TimeframeId[];
  liveTimeframes: TimeframeId[];
  note: string | null;
}

export const REQUIRED_TOP_DOWN_TIMEFRAMES: TimeframeId[] = [
  'M1',
  'M5',
  'M15',
  'M30',
  'H1',
  'H4',
  'D1',
  'W1',
] as TimeframeId[];

/** Structural validation shared by strategies, charts and overall analysis. */
export function validateCandleSeries(candles: Candle[], minBars = 30): { valid: boolean; error: string | null } {
  if (!Array.isArray(candles) || candles.length === 0) {
    return { valid: false, error: 'No candles available' };
  }
  if (candles.length < minBars) {
    return { valid: false, error: `Only ${candles.length} candles; ${minBars} required` };
  }
  let previousTime = -Infinity;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (!c || !Number.isFinite(c.time) || !Number.isFinite(c.open) || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
      return { valid: false, error: `Candle ${i} contains missing or non-finite values` };
    }
    if (c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || c.high < c.low) {
      return { valid: false, error: `Candle ${i} has inconsistent OHLC values` };
    }
    if (c.time <= previousTime) {
      return { valid: false, error: 'Candle timestamps are duplicated or out of order' };
    }
    previousTime = c.time;
  }
  return { valid: true, error: null };
}

export function latestCandleIso(candles: Candle[]): string | null {
  if (!candles.length) return null;
  const t = candles[candles.length - 1]?.time;
  if (!Number.isFinite(t)) return null;
  const date = new Date(t);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function normalizeCandleProvenance(
  input: CandleProvenanceInput | null | undefined,
  params: { symbol: string; timeframe?: TimeframeId; candles: Candle[]; minBars?: number },
): CandleProvenance {
  const minBars = params.minBars ?? 30;
  const series = validateCandleSeries(params.candles, minBars);
  const latest = latestCandleIso(params.candles);
  const provider = typeof input?.provider === 'string' && input.provider.trim() ? input.provider.trim() : null;
  const declaredLive = input?.source === 'LIVE' && input?.isLive !== false && input?.fallback !== true;
  const errorCode = input?.liveErrorCode ?? input?.errorCode ?? null;
  const note = typeof input?.note === 'string' ? input.note : null;
  const hasLiveEvidence = declaredLive && provider !== null && latest !== null;

  let validationError = series.error;
  if (!validationError && !hasLiveEvidence) {
    validationError = declaredLive
      ? 'LIVE payload is missing provider or latest-candle timestamp evidence'
      : 'Provider did not supply verified LIVE candles';
  }

  const isLive = hasLiveEvidence && series.valid;
  return {
    symbol: params.symbol,
    timeframe: params.timeframe,
    source: isLive ? 'LIVE' : 'DEMO',
    isLive,
    provider,
    latestCandleAt: latest,
    fetchedAt: typeof input?.fetchedAt === 'string' ? input.fetchedAt : null,
    fallback: !isLive,
    errorCode: isLive ? null : errorCode ?? (declaredLive ? 'unverified_live_payload' : null),
    note: isLive ? note : note ?? input?.note ?? null,
    candleCount: Array.isArray(params.candles) ? params.candles.length : 0,
    valid: series.valid,
    validationError,
  };
}

/** A default DEMO provenance used when legacy callers pass only candle arrays. */
export function demoProvenance(symbol: string, timeframe: TimeframeId, candles: Candle[], minBars = 30): CandleProvenance {
  return normalizeCandleProvenance(
    { source: 'DEMO', isLive: false, provider: null },
    { symbol, timeframe, candles, minBars },
  );
}

export function buildCompositeProvenance(params: {
  symbol: string;
  current: CandleProvenance;
  timeframes?: Partial<Record<TimeframeId, CandleProvenance>>;
  requiredTimeframes?: TimeframeId[];
}): CompositeProvenance {
  const required = params.requiredTimeframes ?? REQUIRED_TOP_DOWN_TIMEFRAMES;
  const timeframes = { ...(params.timeframes ?? {}) };
  if (params.current.timeframe) timeframes[params.current.timeframe] = params.current;

  const missing: TimeframeId[] = [];
  const demo: TimeframeId[] = [];
  const live: TimeframeId[] = [];
  let latest: string | null = null;
  let provider: string | null = null;

  for (const tf of required) {
    const p = timeframes[tf];
    if (!p || !p.valid) {
      missing.push(tf);
      continue;
    }
    if (p.isLive) {
      live.push(tf);
      provider = provider ?? p.provider;
    } else {
      demo.push(tf);
    }
    if (p.latestCandleAt && (!latest || p.latestCandleAt > latest)) latest = p.latestCandleAt;
  }

  // The selected timeframe itself must be usable before any decision can run.
  const currentUsable = params.current.valid;
  let dataStatus: DataSource;
  if (!currentUsable || live.length + demo.length === 0) dataStatus = 'UNAVAILABLE';
  else if (missing.length > 0) dataStatus = 'UNAVAILABLE';
  else if (demo.length === 0 && live.length === required.length) dataStatus = 'LIVE';
  else dataStatus = 'DEMO';

  const parts: string[] = [];
  if (missing.length) parts.push(`unavailable timeframes: ${missing.join(', ')}`);
  if (demo.length) parts.push(`DEMO timeframes: ${demo.join(', ')}`);
  if (params.current.errorCode) parts.push(`provider status: ${params.current.errorCode}`);
  if (params.current.note) parts.push(params.current.note);

  return {
    dataStatus,
    liveReady: dataStatus === 'LIVE',
    provider: dataStatus === 'LIVE' ? provider ?? params.current.provider : provider ?? params.current.provider,
    latestCandleAt: latest ?? params.current.latestCandleAt,
    requiredTimeframes: required,
    timeframes,
    missingTimeframes: missing,
    demoTimeframes: demo,
    liveTimeframes: live,
    note: parts.length ? parts.join(' · ') : null,
  };
}

export function strategyProvenanceFor(params: {
  strategies: { id: string; number: number; name: string }[];
  timeframe: TimeframeId;
  provenance: CandleProvenance;
}): StrategyProvenance[] {
  const source: DataSource = !params.provenance.valid ? 'UNAVAILABLE' : params.provenance.source;
  return params.strategies.map((s) => ({
    strategyId: s.id,
    number: s.number,
    name: s.name,
    timeframe: params.timeframe,
    source,
    isLive: source === 'LIVE',
    provider: params.provenance.provider,
    latestCandleAt: params.provenance.latestCandleAt,
    candleCount: params.provenance.candleCount,
    valid: params.provenance.valid,
  }));
}
