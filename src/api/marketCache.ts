// Module-level candle cache so pages share fetched data across navigation.
// Every entry keeps the server's `source` / `isLive` flags untouched.

import { fetchCandles, type CandlePayload } from './client';
import type { TimeframeId } from '../engine/types';

const cache = new Map<string, CandlePayload>();
const inflight = new Map<string, Promise<CandlePayload>>();

export function loadCandles(
  symbol: string,
  timeframe: TimeframeId,
  count = 420,
  force = false,
  exchange?: string | null
): Promise<CandlePayload> {
  const key = `${symbol}|${exchange || ''}|${timeframe}|${count}`;
  if (!force) {
    const hit = cache.get(key);
    if (hit) return Promise.resolve(hit);
    const pending = inflight.get(key);
    if (pending) return pending;
  }
  const req = fetchCandles(symbol, timeframe, count, exchange)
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
  count = 420,
  exchange?: string | null
): CandlePayload | undefined {
  return cache.get(`${symbol}|${exchange || ''}|${timeframe}|${count}`);
}

export function clearCandleCache(): void {
  cache.clear();
}
