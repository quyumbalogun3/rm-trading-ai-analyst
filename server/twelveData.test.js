// Regression test for shared Twelve Data cache buckets and credit usage.
import { describe, expect, it } from 'vitest';
import { createTwelveDataClient } from './twelveData.js';

function freshValues(count, endMs) {
  const hour = 60 * 60 * 1000;
  const start = Math.floor(endMs / hour) * hour - (count - 1) * hour;
  return Array.from({ length: count }, (_, i) => {
    const open = 1.08 + i * 0.0001;
    const close = open + 0.00005;
    return {
      datetime: new Date(start + i * hour).toISOString().slice(0, 19).replace('T', ' '),
      open: open.toFixed(5),
      high: (close + 0.00005).toFixed(5),
      low: (open - 0.00005).toFixed(5),
      close: close.toFixed(5),
      volume: '100',
    };
  });
}

describe('Twelve Data candle cache credit sharing', () => {
  it('serves 320 and 420 candle requests from one provider call in the shared bucket', async () => {
    const nowMs = Date.UTC(2026, 11, 27, 15, 0, 0);
    let calls = 0;
    const client = createTwelveDataClient({
      env: { TWELVE_DATA_API_KEY: 'test-key-not-real' },
      now: () => nowMs,
      fetchImpl: async (url) => {
        calls += 1;
        const outputsize = Number(new URL(String(url)).searchParams.get('outputsize')) || 420;
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({ values: freshValues(outputsize, nowMs) }),
        };
      },
    });

    const first = await client.getCandles('EUR/USD', 'H1', 320);
    expect(first.ok).toBe(true);
    expect(first.source).toBe('LIVE');
    expect(first.candles).toHaveLength(320);
    expect(calls).toBe(1);

    const second = await client.getCandles('EUR/USD', 'H1', 420);
    expect(second.ok).toBe(true);
    expect(second.candles).toHaveLength(420);
    expect(second.latestCandleAt).toBe(first.latestCandleAt);
    expect(calls).toBe(1);
    // The returned history must be the most recent slice, not the oldest rows.
    expect(second.candles.at(-1).time).toBe(first.candles.at(-1).time);

    const third = await client.getCandles('EUR/USD', 'H1', 320);
    expect(third.candles).toHaveLength(320);
    expect(calls).toBe(1);

    // A larger history request uses its own larger bucket and one extra call.
    const larger = await client.getCandles('EUR/USD', 'H1', 600);
    expect(larger.candles).toHaveLength(600);
    expect(calls).toBe(2);
  });
});
