// Module-level candle cache so pages share fetched data across navigation.
// Every entry keeps the server's `source` / `isLive` flags untouched.

import { fetchCandles, type CandlePayload } from './client';
import type { TimeframeId } from '../engine/types';

export type { CandlePayload };

const cache = new Map<string, CandlePayload>();
const inflight = new Map<string, Promise<CandlePayload>>();

// One canonical request size and cache key per symbol/timeframe/exchange.
// The chart, strategy detail, Top-Down and Combine 5 pages all share the same
// validated dataset, so switching pages or analysing 30 strategies never
// triggers 30 separate market-data requests.
export const SHARED_CANDLE_COUNT = 320;

function cacheKey(symbol: string, timeframe: TimeframeId, exchange?: string | null): string {
  return `${symbol}|${exchange || ''}|${timeframe}`;
}

export function loadCandles(
  symbol: string,
  timeframe: TimeframeId,
  count = SHARED_CANDLE_COUNT,
  force = false,
  exchange?: string | null
): Promise<CandlePayload> {
  const key = cacheKey(symbol, timeframe, exchange);
  if (!force) {
    const hit = cache.get(key);
    if (hit && hit.candles.length >= Math.min(count, SHARED_CANDLE_COUNT)) return Promise.resolve(hit);
    const pending = inflight.get(key);
    if (pending) return pending;
  }
  const requestCount = Math.max(SHARED_CANDLE_COUNT, count);
  const req = fetchCandles(symbol, timeframe, requestCount, exchange)
    .then((payload) => {
      cache.set(key, payload);
      inflight.delete(key);
      return payload;
    })
    .catch((err) => {
      inflight.delete(key);
      throw err;
    });
  inflight.set(key, req);
  return req;
}

export function getCachedCandles(
  symbol: string,
  timeframe: TimeframeId,
  _count = SHARED_CANDLE_COUNT,
  exchange?: string | null
): CandlePayload | undefined {
  return cache.get(cacheKey(symbol, timeframe, exchange));
}

export function clearCandleCache(): void {
  cache.clear();
}
