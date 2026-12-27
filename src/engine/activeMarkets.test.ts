import { describe, expect, it } from 'vitest';
import {
  ACTIVE_MARKETS,
  ACTIVE_SYMBOLS,
  activeCategoriesFrom,
  getActiveMarket,
  getActivePair,
  isActiveSymbol,
  restrictToActiveMarkets,
} from '../../shared/activeMarkets.js';
import { STRATEGIES } from './strategies/registry';
import { runAllStrategies } from './analysis';
import { generateDemoCandles } from '../../server/demoMarket.js';
import { createTwelveDataClient, TWELVE_DATA_ENV_KEY, validateTwelveDataValues } from '../../server/twelveData.js';

describe('three active markets only', () => {
  it('exposes exactly EUR/USD, GBP/USD and XAU/USD', () => {
    expect(ACTIVE_SYMBOLS).toEqual(['EUR/USD', 'GBP/USD', 'XAU/USD']);
    expect(ACTIVE_MARKETS.map((m) => m.twelveDataSymbol)).toEqual(['EUR/USD', 'GBP/USD', 'XAU/USD']);
    for (const s of ACTIVE_SYMBOLS) {
      expect(isActiveSymbol(s)).toBe(true);
      expect(getActiveMarket(s)).toBeTruthy();
      expect(getActivePair(s)?.symbol).toBe(s);
    }
    for (const blocked of ['USD/JPY', 'AUD/USD', 'XAG/USD', 'BTC/USD', 'ETH/USDT', 'SOL/USD']) {
      expect(isActiveSymbol(blocked)).toBe(false);
      expect(getActiveMarket(blocked)).toBeNull();
    }
  });

  it('filters any mixed catalogue down to the three markets', () => {
    const mixed = [
      { symbol: 'EUR/USD' },
      { symbol: 'BTC/USD' },
      { symbol: 'GBP/USD' },
      { symbol: 'USD/JPY' },
      { symbol: 'XAU/USD' },
      { symbol: 'ETH/USD' },
    ];
    expect(restrictToActiveMarkets(mixed).map((m) => m.symbol)).toEqual(['EUR/USD', 'GBP/USD', 'XAU/USD']);
    expect(activeCategoriesFrom(mixed).map((c) => c.id)).toEqual(['major', 'metal']);
  });

  it('runs all 30 strategies independently on each active market', () => {
    expect(STRATEGIES).toHaveLength(30);
    for (const symbol of ACTIVE_SYMBOLS) {
      const payload = generateDemoCandles(symbol, 'H1', 220) as { source: string; candles: unknown[] };
      expect(payload.source).toBe('DEMO');
      const results = runAllStrategies(STRATEGIES, payload.candles as never[]);
      expect(results).toHaveLength(30);
      for (const result of results) {
        expect(['BUY', 'SELL', 'WAIT', 'CONSOLIDATION', 'NO SETUP']).toContain(result.setup.action);
        expect(result.strategy.id).toBeTruthy();
      }
    }
  });
});

describe('Twelve Data secure integration contract', () => {
  const now = Date.UTC(2026, 0, 15, 12, 0, 0);
  const series = (count: number, end = now) =>
    Array.from({ length: count }, (_, i) => ({
      datetime: new Date(end - (count - i) * 3600_000).toISOString().slice(0, 19).replace('T', ' '),
      open: '1.1000',
      high: '1.1060',
      low: '1.0940',
      close: '1.1030',
      volume: '1200',
    }));

  it('reports missing key and never fabricates live candles', async () => {
    let called = false;
    const client = createTwelveDataClient({
      env: {},
      now: () => now,
      fetchImpl: async () => {
        called = true;
        throw new Error('should not fetch without key');
      },
    });
    expect(client.status().configured).toBe(false);
    expect(client.status().connected).toBe(false);
    expect(client.status().envKey).toBe(TWELVE_DATA_ENV_KEY);
    const result = await client.getCandles('EUR/USD', 'H1', 60);
    expect(result.ok).toBe(false);
    expect(result.error).toBe('missing_api_key');
    expect(called).toBe(false);
  });

  it('accepts fresh validated candles and rejects stale, malformed and insufficient series', () => {
    const valid = validateTwelveDataValues(series(60), 'H1', now, 60) as { ok: boolean; candles: unknown[] };
    expect(valid.ok).toBe(true);
    expect(valid.candles).toHaveLength(60);

    const staleEnd = now - 48 * 3600_000;
    const stale = validateTwelveDataValues(series(60, staleEnd), 'H1', now, 60) as { ok: boolean; error: string };
    expect(stale.ok).toBe(false);
    expect(stale.error).toBe('stale_data');

    const bad = series(60);
    (bad[3] as { close: string }).close = 'not-a-number';
    const invalid = validateTwelveDataValues(bad, 'H1', now, 60) as { ok: boolean; error: string };
    expect(invalid.ok).toBe(false);
    expect(invalid.error).toBe('invalid_candle');

    const short = validateTwelveDataValues(series(12), 'H1', now, 60) as { ok: boolean; error: string };
    expect(short.ok).toBe(false);
    expect(short.error).toBe('insufficient_history');
  });

  it('blocks non-active symbols before any provider request and keeps key values out of status', async () => {
    let called = false;
    const secret = 'do-not-print-this-test-key';
    const client = createTwelveDataClient({
      env: { [TWELVE_DATA_ENV_KEY]: secret },
      now: () => now,
      fetchImpl: async () => {
        called = true;
        throw new Error('network unavailable');
      },
    });
    expect(JSON.stringify(client.status())).not.toContain(secret);
    const blocked = await client.getCandles('BTC/USD', 'H1', 60);
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toBe('market_not_active');
    expect(called).toBe(false);
  });
});
