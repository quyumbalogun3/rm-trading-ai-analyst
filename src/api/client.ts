// Browser API client. Every candle payload carries its own `source` /
// `isLive` flags so the UI can never mistake demo data for live quotes.

import type { Candle, TimeframeId } from '../engine/types';

export interface CandlePayload {
  symbol: string;
  timeframe: TimeframeId;
  source: 'DEMO' | 'LIVE';
  isLive: boolean;
  generatedAt: string;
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
