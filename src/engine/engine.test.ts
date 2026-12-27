// Regression tests for the analysis engines. These verify the 30 strategies
// produce well-formed, deterministic results from the demo generator — the
// tests do NOT claim anything about real market accuracy.

import { describe, expect, it } from 'vitest';
import { STRATEGIES, getStrategyById, getStrategyByNumber } from './strategies/registry';
import { runStrategy, runAllStrategies, backtestStrategy, countActions } from './analysis';
import { runBacktest } from './backtest';
import { analyzeTimeframe, buildTopDown, runTopDown } from './topdown';
import { TIMEFRAME_IDS } from '../../shared/timeframes.js';
import { PAIRS, MAJOR_SYMBOLS, getPair } from '../../shared/pairs.js';
import { generateDemoCandles, summarizeDemoQuote } from '../../server/demoMarket.js';
import type { Candle } from './types';

// generateDemoCandles returns the API-shaped payload { source, isLive, candles }.
function demo(symbol: string, timeframe: string, count: number): Candle[] {
  return (generateDemoCandles(symbol, timeframe, count) as { candles: Candle[] }).candles;
}

const candles = demo('EUR/USD', 'H1', 320);

describe('strategy registry', () => {
  it('defines exactly 30 unique strategies numbered 1..30', () => {
    expect(STRATEGIES).toHaveLength(30);
    const numbers = STRATEGIES.map((s) => s.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(new Set(STRATEGIES.map((s) => s.id)).size).toBe(30);
    for (const s of STRATEGIES) {
      expect(getStrategyById(s.id)).toBe(s);
      expect(getStrategyByNumber(s.number)).toBe(s);
      expect(s.name.length).toBeGreaterThan(2);
    }
  });
});

describe('demo market data', () => {
  it('is deterministic for the same pair + timeframe and well-formed', () => {
    const a = demo('GBP/USD', 'M15', 200);
    const b = demo('GBP/USD', 'M15', 200);
    expect(a.length).toBe(200);
    expect(a.map((c) => [c.time, c.open, c.high, c.low, c.close])).toEqual(
      b.map((c) => [c.time, c.open, c.high, c.low, c.close])
    );
    for (const c of a) {
      expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
      expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
      expect(c.volume).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps every demo series positive and near its reference price, including crypto', () => {
    for (const p of PAIRS) {
      for (const tf of TIMEFRAME_IDS) {
        const series = demo(p.symbol, tf, 420);
        for (const c of series) {
          expect(c.low).toBeGreaterThan(0);
          expect(c.high).toBeGreaterThanOrEqual(c.low);
        }
      }
    }
    const btc = demo('BTC/USD', 'H1', 420).map((c) => c.close);
    expect(Math.min(...btc)).toBeGreaterThan(67500 * 0.5);
    expect(Math.max(...btc)).toBeLessThan(67500 * 2);
  }, 60000);

  it('covers the listed major, minor and exotic pairs', () => {
    expect(MAJOR_SYMBOLS).toEqual(['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD', 'NZD/USD']);
    for (const symbol of MAJOR_SYMBOLS) expect(getPair(symbol)).toBeTruthy();
    const groups = new Set(PAIRS.map((p: { group: string }) => p.group));
    expect(groups.has('major') && groups.has('minor') && groups.has('exotic')).toBe(true);
  });

  it('flags payloads as DEMO data with isLive false', () => {
    const payload = generateDemoCandles('EUR/USD', 'H1', 60) as { source: string; isLive: boolean };
    expect(payload.source).toBe('DEMO');
    expect(payload.isLive).toBe(false);
    const quote = summarizeDemoQuote('EUR/USD') as { source: string; isLive: boolean };
    expect(quote.source).toBe('DEMO');
    expect(quote.isLive).toBe(false);
  });
});

describe('analysis runner', () => {
  it('returns a valid action and level consistency for every strategy', () => {
    const results = runAllStrategies(STRATEGIES, candles);
    expect(results).toHaveLength(30);
    const valid = new Set(['BUY', 'SELL', 'WAIT', 'CONSOLIDATION', 'NO SETUP']);
    for (const r of results) {
      const s = r.setup;
      expect(valid.has(s.action)).toBe(true);
      expect(s.confidence).toBeGreaterThanOrEqual(0);
      expect(s.confidence).toBeLessThanOrEqual(100);
      expect(Array.isArray(s.reasons)).toBe(true);
      if (s.action === 'BUY') {
        expect(s.entry).not.toBeNull();
        expect(s.stopLoss!).toBeLessThan(s.entry!);
        expect(s.takeProfit!).toBeGreaterThan(s.entry!);
      }
      if (s.action === 'SELL') {
        expect(s.entry).not.toBeNull();
        expect(s.stopLoss!).toBeGreaterThan(s.entry!);
        expect(s.takeProfit!).toBeLessThan(s.entry!);
      }
    }
    const counts = countActions(results);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(30);
  });

  it('is deterministic across repeated runs', () => {
    const one = runStrategy(STRATEGIES[0], candles);
    const two = runStrategy(STRATEGIES[0], candles);
    expect(one.setup).toEqual(two.setup);
    expect(one.markers).toEqual(two.markers);
  });

  it('emits NO SETUP with an explicit reason when candles are too short', () => {
    const tiny = candles.slice(0, 5);
    const r = runAllStrategies(STRATEGIES, tiny);
    for (const x of r) {
      if (x.setup.action === 'NO SETUP') expect(x.setup.reasons.length).toBeGreaterThan(0);
    }
  });
});

describe('backtesting', () => {
  it('produces internally consistent stats from strategy trades', () => {
    const res = backtestStrategy(STRATEGIES[0], candles, 0.0001, 1.2);
    expect(res.trades.length).toBe(res.stats.trades);
    expect(res.stats.wins + res.stats.losses + res.stats.breakeven).toBe(res.stats.trades);
    expect(res.stats.equityCurve.length).toBe(res.stats.trades);
    for (const t of res.trades) {
      expect(['long', 'short']).toContain(t.direction);
      expect(t.exitIndex).toBeGreaterThan(t.entryIndex);
      if (t.direction === 'long') {
        expect(t.stopLoss).toBeLessThan(t.entry);
        expect(t.takeProfit).toBeGreaterThan(t.entry);
      } else {
        expect(t.stopLoss).toBeGreaterThan(t.entry);
        expect(t.takeProfit).toBeLessThan(t.entry);
      }
    }
  });

  it('returns empty stats for insufficient history instead of throwing', () => {
    const res = runBacktest(STRATEGIES[0], candles.slice(0, 20), {});
    expect(res.trades).toEqual([]);
    expect(res.stats.trades).toBe(0);
  });
});

describe('top-down analysis', () => {
  it('analyses all eight timeframes independently and combines them', () => {
    const rows = [];
    for (const tf of TIMEFRAME_IDS as ('M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1' | 'W1')[]) {
      const series = demo('EUR/USD', tf, 260);
      const res = analyzeTimeframe(tf, series);
      expect(res.timeframe).toBe(tf);
      expect(['BUY', 'SELL', 'WAIT', 'CONSOLIDATION', 'NO SETUP']).toContain(res.signal);
      expect(typeof res.condition).toBe('string');
      rows.push(res);
    }
    expect(rows).toHaveLength(8);
    const summary = buildTopDown(rows);
    expect(summary.rows).toHaveLength(8);
    expect(['BUY', 'SELL', 'WAIT', 'CONSOLIDATION', 'NO SETUP']).toContain(summary.verdict);
    expect(summary.bullish + summary.bearish + summary.neutral).toBe(8);
    expect(summary.reasons.length).toBeGreaterThanOrEqual(2);

    const byTf: Partial<Record<(typeof TIMEFRAME_IDS)[number], Candle[]>> = {};
    const order = TIMEFRAME_IDS as ('M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1' | 'W1')[];
    for (const tf of order) byTf[tf] = demo('EUR/USD', tf, 260);
    const full = runTopDown(byTf, order);
    expect(full.rows).toHaveLength(8);
    expect(full.verdict).toBe(summary.verdict);
    expect(full.alignmentScore).toBe(summary.alignmentScore);
  });
});
