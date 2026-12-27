// Browser API client. Every candle payload carries its own `source` /
// `isLive` flags so the UI can never mistake demo data for live quotes.

import type { Candle, TimeframeId } from '../engine/types';

export interface CandlePayload {
  symbol: string;
  timeframe: TimeframeId;
  source: 'DEMO' | 'LIVE';
  isLive: boolean;
  provider?: string | null;
  generatedAt: string;
  fetchedAt?: string | null;
  latestCandleAt?: string | null;
  fallback?: boolean;
  liveErrorCode?: string | null;
  dataStatus?: string;
  dataWarning?: string | null;
  note: string;
  candles: Candle[];
}

export interface QuotePayload {
  symbol: string;
  source: 'DEMO' | 'LIVE';
  isLive: boolean;
  generatedAt: string;
  last: number;
  open: number;
  high: number;
  low: number;
  change: number;
  changePct: number;
}

export interface ProviderStatus {
  id: string;
  name: string;
  purpose: string;
  envKey: string | null;
  apiKeyConfigured: boolean;
  connected: boolean;
  status: string;
  detail: string;
}

export interface MarketStatus {
  mode: 'demo' | 'live';
  liveConnected: boolean;
  tradingExecutionEnabled: boolean;
  notice: string;
  providers: ProviderStatus[];
  checkedAt: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { message?: string; error?: string };
      if (body.message) message = body.message;
      else if (body.error) message = body.error;
    } catch {
      /* keep status message */
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function fetchMarketStatus(): Promise<MarketStatus> {
  return getJson<MarketStatus>('/api/market/status');
}

export function fetchCandles(
  symbol: string,
  timeframe: TimeframeId,
  count = 420,
  exchange?: string | null
): Promise<CandlePayload> {
  const q = new URLSearchParams({ symbol, timeframe, limit: String(count) });
  if (exchange) q.set('exchange', exchange);
  return getJson<CandlePayload>(`/api/market/candles?${q.toString()}`);
}

// ---------------------------------------------------------------------------
// RM AI LEARNING SYSTEM API
// ---------------------------------------------------------------------------
export interface LearningOutcome {
  status: 'waiting_entry' | 'open' | 'win' | 'loss' | 'ambiguous' | 'invalidated' | 'expired' | 'not_applicable' | 'unresolved_data';
  terminal?: boolean;
  entered?: boolean;
  tp1Reached?: boolean;
  tp2Reached?: boolean;
  tp3Reached?: boolean;
  stopLossReached?: boolean;
  ambiguous?: boolean;
  result?: string | null;
  outcomeR?: number | null;
  reason?: string;
  maxFavorableExcursion?: number | null;
  maxAdverseExcursion?: number | null;
  followThroughAmbiguous?: boolean;
  evaluatedAt?: string;
  lastMonitoredCandleAtIso?: string | null;
}

export interface LearningSignalSummary {
  id: string;
  fingerprint: string;
  source: 'LIVE' | 'DEMO';
  symbol: string;
  timeframe: string;
  action: string;
  confidence: number;
  marketCondition?: string;
  analysisAt?: string;
  recordedAt?: string;
  trade?: { entry: number; stopLoss: number; tp1: number; tp2: number; tp3: number; riskReward: number } | null;
  outcome?: LearningOutcome | null;
  investigationStatus?: string | null;
  hasInvestigation?: boolean;
}

export interface LearningStats {
  totalSignals: number;
  buySignals: number;
  sellSignals: number;
  waitSignals: number;
  actionableSignals: number;
  waitingOrOpen: number;
  wins: number;
  losses: number;
  ambiguous: number;
  invalidated: number;
  expired: number;
  completedObservations: number;
  resolvedObservations: number;
  winRate: number | null;
  avgRiskReward: number | null;
  avgR: number | null;
  totalR: number | null;
  maxDrawdownR: number | null;
  latestSignalAt: string | null;
}

export interface LearningOverview {
  summary: {
    generatedAt: string;
    stats: Record<string, LearningStats>;
    rankings: Record<string, Array<Record<string, unknown>>>;
    marketPerformance: Record<string, Array<Record<string, unknown>>>;
    timeframePerformance: Record<string, Array<Record<string, unknown>>>;
    conditionPerformance: Record<string, Array<Record<string, unknown>>>;
    failureReasons: Record<string, Array<Record<string, unknown>>>;
    successfulPatterns: Record<string, Array<Record<string, unknown>>>;
    memory: Record<string, Record<string, unknown> & { repeatedStrategyFailures?: unknown[]; successfulUnderConditions?: unknown[] }>;
    improvementReports: Record<string, { proposals?: Array<Record<string, unknown>>; policy?: string }>;
    alerts: Array<Record<string, unknown>>;
  };
  recentSignals: LearningSignalSummary[];
  storage: { persistent: boolean; storagePath: string; preferredPath: string; warning: string | null; note: string };
  counts: { signals: number; evaluations: number; investigations: number; alerts: number };
  generatedAt: string;
}

export interface LearningSignalDetail {
  signal: Record<string, unknown> & {
    id: string;
    symbol: string;
    timeframe: string;
    source: 'LIVE' | 'DEMO';
    action: string;
    confidence: number;
    confidenceExplanation?: string;
    marketCondition?: string;
    trend?: string;
    trade?: Record<string, unknown> | null;
    strategies?: Array<Record<string, unknown>>;
    timeframeRows?: Array<Record<string, unknown>>;
    reasonLines?: string[];
    entry?: number | null;
    stopLoss?: number | null;
    tp1?: number | null;
    tp2?: number | null;
    tp3?: number | null;
    riskReward?: number | null;
    originalCandles?: Candle[];
    topDownCandles?: Record<string, Candle[]>;
  };
  summary: LearningSignalSummary;
  outcome: LearningOutcome | null;
  decision: string;
  investigation: Record<string, unknown> | null;
  alerts: Array<Record<string, unknown>>;
  historicalComparison: Record<string, unknown>;
  storage: { persistent: boolean; note: string; warning: string | null };
}

export function recordLearningSignal(payload: unknown): Promise<{ created: boolean; signal: LearningSignalSummary; outcome?: LearningOutcome | null }> {
  return fetch('/api/learning/signals', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `Could not record signal (${res.status})`);
    return body;
  });
}

export function fetchLearningOverview(): Promise<LearningOverview> {
  return getJson<LearningOverview>('/api/learning/overview');
}

export function fetchLearningSignals(source?: string): Promise<{ signals: LearningSignalSummary[]; total: number }> {
  const q = source ? `?source=${encodeURIComponent(source)}&limit=200` : '?limit=200';
  return getJson(`/api/learning/signals${q}`);
}

export function fetchLearningInvestigations(source?: string): Promise<{ investigations: Array<Record<string, any>>; total: number }> {
  const q = source ? `?source=${encodeURIComponent(source)}` : '';
  return getJson(`/api/learning/investigations${q}`);
}

export function fetchLearningSignal(id: string): Promise<LearningSignalDetail> {
  return getJson<LearningSignalDetail>(`/api/learning/signals/${encodeURIComponent(id)}`);
}

export function monitorLearningSignal(id: string): Promise<unknown> {
  return fetch(`/api/learning/signals/${encodeURIComponent(id)}/monitor`, { method: 'POST', headers: { 'Content-Type': 'application/json' } }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `Monitoring failed (${res.status})`);
    return body;
  });
}

export function monitorAllLearningSignals(limit = 10): Promise<unknown> {
  return fetch('/api/learning/monitor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ limit }),
  }).then(async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `Monitoring failed (${res.status})`);
    return body;
  });
}

export function markLearningAlertsRead(ids?: string[]): Promise<unknown> {
  return fetch('/api/learning/alerts/read', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(ids ? { ids } : { ids: true }),
  }).then((res) => res.json());
}

export function fetchQuote(symbol: string, exchange?: string | null): Promise<QuotePayload> {
  const q = new URLSearchParams({ symbol });
  if (exchange) q.set('exchange', exchange);
  return getJson<QuotePayload>(`/api/quote?${q.toString()}`);
}

// ---------------------------------------------------------------------------
// Instrument catalogue API (dynamic discovery)
// ---------------------------------------------------------------------------

export interface ExchangeListing {
  exchange: string;
  marketSymbol: string;
  price: number | null;
  vol24hUsd: number | null;
  listedAt: string | null;
  rawQuote?: string;
}

export interface InstrumentRecord {
  symbol: string;
  base: string;
  quote: string;
  name: string;
  market: 'forex' | 'crypto';
  group: string;
  category: string;
  digits: number;
  pipSize: number;
  demoBase: number | null;
  referencePrice: number | null;
  referenceSource: string;
  exchanges: string[];
  exchangeListings: ExchangeListing[];
  primaryExchange: string | null;
  liquidity: 'high' | 'medium' | 'low' | 'unknown';
  liquidityBasis: string;
  vol24hUsd: number | null;
  dataStatus: 'demo-analysis' | 'unavailable' | string;
  liveDataAvailable: boolean;
  dataWarning: string | null;
  sources: string[];
  listedAt: string | null;
  rank: number | null;
  cgId?: string;
}

export interface ExchangeProviderStatus {
  id: string;
  name: string;
  connected: boolean;
  listings?: number;
  instruments?: number;
  error: string | null;
  fetchedAt?: string | null;
  purpose?: string;
  rows?: number;
}

export interface InstrumentCatalog {
  source: string;
  generatedAt: string;
  liveDataConnected: boolean;
  staticCount: number;
  dynamicCount: number;
  total: number;
  categories: { id: string; label: string; count: number; market?: 'forex' | 'crypto' }[];
  exchanges: ExchangeProviderStatus[];
  providers: ExchangeProviderStatus[];
  instruments: InstrumentRecord[];
}

export function fetchInstruments(refresh = false): Promise<InstrumentCatalog> {
  return getJson<InstrumentCatalog>(`/api/instruments${refresh ? '?refresh=1' : ''}`);
}
