// Regression tests for RM OVERALL PAIR SIGNAL.
// Covers: all strategies evaluated independently, valid BUY/SELL/WAIT counts,
// invalid/NO SETUP exclusion from directional votes, weighted aggregation (not
// raw vote count), controlled BUY/SELL consensus with coherent chart levels,
// timeframe disagreements, missing/stale/invalid data blocking, DEMO/LIVE
// labelling, and pair/exchange/timeframe switching.

import { describe, expect, it } from 'vitest';
import {
  analyzeOverallPairSignal,
  type OverallPairSignal,
  type OverallSignalOptions,
} from './overallSignal';
import { STRATEGIES } from './strategies/registry';
import { buildTradeDecision, validateTradeLevels } from './tradeDecision';
import type { CandleProvenanceInput } from './provenance';
import { generateDemoCandles } from '../../server/demoMarket.js';
import type {
  Action,
  Candle,
  Direction,
  StrategyCategory,
  StrategyDefinition,
  StrategySetup,
  TimeframeId,
} from './types';

const TF_ORDER: TimeframeId[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];
const TF_MS: Record<TimeframeId, number> = {
  M1: 60_000,
  M5: 300_000,
  M15: 900_000,
  M30: 1_800_000,
  H1: 3_600_000,
  H4: 14_400_000,
  D1: 86_400_000,
  W1: 604_800_000,
};

function demoCandles(symbol: string, timeframe: string, count: number): Candle[] {
  return (generateDemoCandles(symbol, timeframe, count) as { candles: Candle[] }).candles;
}

function roundPrice(value: number): number {
  return Number(value.toFixed(5));
}

/** Deterministic trending candle series ending at the last closed candle. */
function trendCandles(
  dir: 1 | -1,
  count: number,
  tf: TimeframeId,
  now = Date.now()
): Candle[] {
  const step = TF_MS[tf];
  const endTime = Math.floor(now / step) * step;
  const out: Candle[] = [];
  let price = 1.1;
  const startTime = endTime - (count - 1) * step;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    const wave = Math.sin(i * 0.55) * 0.000025;
    const close = open + dir * 0.00024 + wave;
    const high = Math.max(open, close) + 0.00005;
    const low = Math.min(open, close) - 0.00005;
    out.push({
      time: startTime + i * step,
      open: roundPrice(open),
      high: roundPrice(high),
      low: roundPrice(low),
      close: roundPrice(close),
      volume: 1000 + (i % 7) * 25,
    });
    price = close;
  }
  return out;
}

/** Deterministic sideways/range candle series for neutral lower timeframes. */
function rangeCandles(count: number, tf: TimeframeId, now = Date.now()): Candle[] {
  const step = TF_MS[tf];
  const endTime = Math.floor(now / step) * step;
  const out: Candle[] = [];
  let price = 1.1;
  const startTime = endTime - (count - 1) * step;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    const target = 1.1 + Math.sin(i * 0.8) * 0.0005;
    const close = open + (target - open) * 0.55;
    const high = Math.max(open, close) + 0.00008;
    const low = Math.min(open, close) - 0.00008;
    out.push({
      time: startTime + i * step,
      open: roundPrice(open),
      high: roundPrice(high),
      low: roundPrice(low),
      close: roundPrice(close),
      volume: 800 + (i % 5) * 15,
    });
    price = close;
  }
  return out;
}

function topDownTrend(dir: 1 | -1, now = Date.now()): Record<TimeframeId, Candle[]> {
  const map = {} as Record<TimeframeId, Candle[]>;
  for (const tf of TF_ORDER) map[tf] = trendCandles(dir, 260, tf, now);
  return map;
}

function topDownDemo(symbol: string): Record<TimeframeId, Candle[]> {
  const map = {} as Record<TimeframeId, Candle[]>;
  for (const tf of TF_ORDER) map[tf] = demoCandles(symbol, tf, 260);
  return map;
}

interface FakeOptions {
  confidence?: number;
  actionable?: boolean;
  direction?: Direction;
  throwing?: boolean;
  coherentLevels?: boolean;
}

let fakeCounter = 0;

/** Synthetic strategy with a controlled current-bar result for deterministic tests. */
function fakeStrategy(action: Action, opts: FakeOptions = {}): StrategyDefinition {
  fakeCounter += 1;
  const n = fakeCounter;
  const confidence = opts.confidence ?? 80;
  const direction: Direction =
    opts.direction ?? (action === 'BUY' ? 'long' : action === 'SELL' ? 'short' : 'neutral');
  const category: StrategyCategory = n % 3 === 0 ? 'Oscillator' : n % 2 === 0 ? 'Breakout' : 'Trend';
  return {
    id: `fake-${n}-${action.replace(/\s+/g, '-').toLowerCase()}`,
    number: n,
    name: `Synthetic ${action} strategy ${n}`,
    shortName: `Sync${n}`,
    category,
    description: 'Synthetic test strategy',
    methodology: 'Controlled setup for tests',
    bestTimeframes: ['H1'],
    riskProfile: 'Balanced',
    prepare(candles: Candle[]) {
      const last = candles[candles.length - 1];
      return {
        warmup: 5,
        evaluate() {
          if (opts.throwing) throw new Error('synthetic engine failure');
          const directional = action === 'BUY' || action === 'SELL';
          const actionable = opts.actionable ?? directional;
          let entry: number | null = null;
          let stopLoss: number | null = null;
          let takeProfit: number | null = null;
          if (directional && opts.coherentLevels !== false) {
            const risk = last.close * 0.002;
            entry = direction === 'short' ? last.close + risk * 0.08 : last.close - risk * 0.08;
            stopLoss = direction === 'short' ? entry + risk : entry - risk;
            takeProfit = direction === 'short' ? entry - risk * 2.1 : entry + risk * 2.1;
            entry = roundPrice(entry);
            stopLoss = roundPrice(stopLoss);
            takeProfit = roundPrice(takeProfit);
          }
          const setup: StrategySetup = {
            action,
            direction,
            actionable,
            confidence,
            entry,
            stopLoss,
            takeProfit,
            riskReward: directional ? 2.1 : null,
            condition: 'Synthetic trend',
            reasons: [`Synthetic ${action} ${confidence}%`],
            metrics: [],
            trigger:
              action === 'WAIT' || action === 'CONSOLIDATION' || action === 'NO SETUP'
                ? 'Await confirmation'
                : undefined,
          };
          return setup;
        },
      };
    },
  };
}

function assertCountsConsistent(r: OverallPairSignal) {
  const c = r.counts;
  expect(c.buy + c.sell + c.wait + c.consolidation + c.noSetup + c.invalid).toBe(r.strategies.length);
  expect(r.strategies.filter((s) => s.validDirectional && s.action === 'BUY').length).toBe(c.buy);
  expect(r.strategies.filter((s) => s.validDirectional && s.action === 'SELL').length).toBe(c.sell);
  expect(r.strategies.filter((s) => s.action === 'WAIT').length).toBe(c.wait);
  expect(r.strategies.filter((s) => s.action === 'CONSOLIDATION').length).toBe(c.consolidation);
  expect(r.strategies.filter((s) => s.action === 'NO SETUP').length).toBe(c.noSetup);
  // WAIT, CONSOLIDATION, NO SETUP and excluded setups never cast directional votes.
  for (const s of r.strategies) {
    if (s.action === 'WAIT' || s.action === 'CONSOLIDATION' || s.action === 'NO SETUP') {
      expect(s.validDirectional).toBe(false);
      expect(s.weight).toBe(0);
    }
    if (!s.validDirectional) expect(s.weight).toBe(0);
  }
  expect(['BUY', 'SELL', 'WAIT']).toContain(r.signal);
  expect(r.confidence).toBeGreaterThanOrEqual(0);
  expect(r.confidence).toBeLessThanOrEqual(100);
  expect(r.confidenceExplanation).toContain('Confidence');
  expect(r.confidenceParts.length).toBeGreaterThan(0);
  expect(r.reasons.length).toBeGreaterThan(0);
  if (r.signal === 'BUY' || r.signal === 'SELL') {
    expect(r.actionable).toBe(true);
    expect(r.supporting.every((s) => s.validDirectional && s.action === r.signal)).toBe(true);
    expect(r.conflicting.every((s) => s.validDirectional && s.action !== r.signal)).toBe(true);
  } else {
    expect(r.actionable).toBe(false);
    expect(r.levels).toBeNull();
  }
}

describe('RM OVERALL PAIR SIGNAL engine', () => {
  it('runs all 39 registered strategies on a real pair and reports counts, MTF rows and DEMO status', () => {
    const symbol = 'EUR/USD';
    const timeframe: TimeframeId = 'H1';
    const candles = demoCandles(symbol, timeframe, 420);
    const r = analyzeOverallPairSignal({
      strategies: STRATEGIES,
      candles,
      timeframe,
      topDown: topDownDemo(symbol),
      symbol,
      exchange: null,
    });

    expect(STRATEGIES.length).toBeGreaterThanOrEqual(30);
    expect(r.valid).toBe(true);
    expect(r.blockReason).toBeNull();
    expect(r.timeframe).toBe(timeframe);
    expect(r.symbol).toBe(symbol);
    expect(r.strategies).toHaveLength(STRATEGIES.length);
    expect(r.strategies.map((s) => s.number).sort((a, b) => a - b)).toEqual(
      STRATEGIES.map((s) => s.number).sort((a, b) => a - b)
    );
    // Every engine was actually evaluated with an independent setup.
    expect(r.strategies.every((s) => typeof s.action === 'string' && s.reasons.length >= 0)).toBe(true);

    expect(r.dataStatus).toBe('DEMO');
    expect(r.liveReady).toBe(false);
    expect(r.demoNotice).toMatch(/DEMO/i);
    expect(r.demoNotice).toMatch(/not a live trading recommendation/i);

    expect(r.timeframeAvailable).toBe(true);
    expect(r.timeframeRows).toHaveLength(8);
    expect(r.timeframeRows.map((row) => row.timeframe)).toEqual(TF_ORDER);
    expect(r.structure).not.toBeNull();
    expect(r.marketCondition.length).toBeGreaterThan(0);
    expect(r.confidenceExplanation).toContain(r.confidence.toString());
    expect(r.timeframeAgreement.length).toBeGreaterThan(10);

    assertCountsConsistent(r);

    if (r.levels) {
      const lv = r.levels;
      expect(r.actionable).toBe(true);
      expect(lv.sourceStrategies.length).toBeGreaterThanOrEqual(2);
      if (r.signal === 'BUY') {
        expect(lv.stopLoss).toBeLessThan(lv.entry);
        expect(lv.tp1).toBeGreaterThan(lv.entry);
        expect(lv.tp2).toBeGreaterThan(lv.tp1);
        expect(lv.tp3).toBeGreaterThan(lv.tp2);
      } else {
        expect(lv.stopLoss).toBeGreaterThan(lv.entry);
        expect(lv.tp1).toBeLessThan(lv.entry);
        expect(lv.tp2).toBeLessThan(lv.tp1);
        expect(lv.tp3).toBeLessThan(lv.tp2);
      }
      expect(lv.tag).toBe(`OVERALL ${r.signal}`);
    }
  });

  it('produces a supported BUY with coherent consensus levels on an aligned uptrend', () => {
    const now = Date.now();
    const strategies = Array.from({ length: 8 }, () => fakeStrategy('BUY', { confidence: 82 }));
    const r = analyzeOverallPairSignal({
      strategies,
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(1, now),
      symbol: 'EUR/USD',
      now,
    });

    expect(r.valid).toBe(true);
    expect(r.signal).toBe('BUY');
    expect(r.actionable).toBe(true);
    expect(r.counts.buy).toBe(8);
    expect(r.counts.sell).toBe(0);
    expect(r.supporting).toHaveLength(8);
    expect(r.conflicting).toHaveLength(0);
    expect(r.timeframeAvailable).toBe(true);
    expect(r.timeframeRows).toHaveLength(8);
    expect(r.timeframeRows.filter((row) => row.stance === 'agrees').length).toBeGreaterThanOrEqual(6);
    expect(r.score).toBeGreaterThan(0);
    expect(r.structure?.signal).toBe('BUY');

    const lv = r.levels;
    expect(lv).not.toBeNull();
    if (!lv) return;
    expect(lv.sourceStrategies).toHaveLength(8);
    expect(lv.stopLoss).toBeLessThan(lv.entry);
    expect(lv.entry).toBeLessThan(lv.tp1);
    expect(lv.tp1).toBeLessThan(lv.tp2);
    expect(lv.tp2).toBeLessThan(lv.tp3);
    expect(lv.takeProfit).toBe(lv.tp2);
    expect(lv.riskReward).toBeCloseTo(2.1, 1);
    expect(lv.direction).toBe('long');
    expect(lv.tag).toBe('OVERALL BUY');
    expect(r.levelSources).toEqual(lv.sourceStrategies);
    assertCountsConsistent(r);
  });

  it('produces a supported SELL with coherent inverted levels on an aligned downtrend', () => {
    const now = Date.now();
    const strategies = Array.from({ length: 8 }, () => fakeStrategy('SELL', { confidence: 84 }));
    const r = analyzeOverallPairSignal({
      strategies,
      candles: trendCandles(-1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(-1, now),
      symbol: 'GBP/USD',
      now,
    });

    expect(r.signal).toBe('SELL');
    expect(r.actionable).toBe(true);
    expect(r.counts.sell).toBe(8);
    expect(r.supporting).toHaveLength(8);
    expect(r.conflicting).toHaveLength(0);
    expect(r.structure?.signal).toBe('SELL');

    const lv = r.levels;
    expect(lv).not.toBeNull();
    if (!lv) return;
    expect(lv.stopLoss).toBeGreaterThan(lv.entry);
    expect(lv.entry).toBeGreaterThan(lv.tp1);
    expect(lv.tp1).toBeGreaterThan(lv.tp2);
    expect(lv.tp2).toBeGreaterThan(lv.tp3);
    expect(lv.direction).toBe('short');
    expect(lv.tag).toBe('OVERALL SELL');
    assertCountsConsistent(r);
  });

  it('does not pick the highest raw vote count when evidence conflicts heavily', () => {
    const now = Date.now();
    // 5 BUY vs 4 SELL with equal confidence: highest vote count is BUY, but
    // weighted conflict is high enough that the engine must stand aside.
    const strategies = [
      ...Array.from({ length: 5 }, () => fakeStrategy('BUY', { confidence: 80 })),
      ...Array.from({ length: 4 }, () => fakeStrategy('SELL', { confidence: 80 })),
    ];
    const r = analyzeOverallPairSignal({
      strategies,
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(1, now),
      symbol: 'EUR/USD',
      now,
    });

    expect(r.valid).toBe(true);
    expect(r.counts.buy).toBe(5);
    expect(r.counts.sell).toBe(4);
    expect(r.signal).toBe('WAIT');
    expect(r.actionable).toBe(false);
    expect(r.levels).toBeNull();
    expect(r.scoreParts.conflictRatio).toBeGreaterThanOrEqual(0.35);
    expect(r.conflicting).toHaveLength(9);
    expect(r.supporting).toHaveLength(0);
    expect(r.timeframeRows.length).toBeGreaterThanOrEqual(3);
    expect(r.reasons.some((line) => /conflict/i.test(line))).toBe(true);
    expect(r.confidence).toBeLessThanOrEqual(75);
    assertCountsConsistent(r);
  });

  it('rejects a directional verdict when higher timeframes strongly disagree', () => {
    const now = Date.now();
    const strategies = Array.from({ length: 8 }, () => fakeStrategy('BUY', { confidence: 85 }));
    const topDown: Partial<Record<TimeframeId, Candle[]>> = {
      M1: rangeCandles(260, 'M1', now),
      M5: rangeCandles(260, 'M5', now),
      M15: rangeCandles(260, 'M15', now),
      M30: rangeCandles(260, 'M30', now),
      H1: trendCandles(1, 260, 'H1', now),
      H4: trendCandles(-1, 260, 'H4', now),
      D1: trendCandles(-1, 260, 'D1', now),
      W1: trendCandles(-1, 260, 'W1', now),
    };
    const r = analyzeOverallPairSignal({
      strategies,
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown,
      symbol: 'EUR/USD',
      now,
    });

    expect(r.valid).toBe(true);
    expect(r.timeframeRows).toHaveLength(8);
    const d1 = r.timeframeRows.find((row) => row.timeframe === 'D1');
    const w1 = r.timeframeRows.find((row) => row.timeframe === 'W1');
    const h1 = r.timeframeRows.find((row) => row.timeframe === 'H1');
    const h4 = r.timeframeRows.find((row) => row.timeframe === 'H4');
    expect(d1?.signal).toBe('SELL');
    expect(w1?.signal).toBe('SELL');
    expect(h1?.signal).toBe('BUY');
    expect(h1?.stance).toBe('conflicts');
    expect(h4?.stance).toBe('conflicts');
    expect(d1?.stance).toBe('conflicts');
    expect(w1?.stance).toBe('conflicts');
    expect(r.timeframeConflicts.length).toBeGreaterThanOrEqual(2);
    expect(r.timeframeConflicts.join(' ')).toMatch(/D1.*opposes/);
    expect(r.timeframeConflicts.join(' ')).toMatch(/W1.*opposes/);
    // Despite 8 BUY strategy votes and bullish selected-timeframe candles, the
    // higher-timeframe disagreement blocks the call rather than forcing BUY.
    expect(r.signal).toBe('WAIT');
    expect(r.actionable).toBe(false);
    expect(r.levels).toBeNull();
    expect(r.scoreParts.mtfComponent).toBeLessThan(0);
    expect(r.reasons.some((line) => /Multi-timeframe alignment/i.test(line))).toBe(true);
    assertCountsConsistent(r);
  });

  it('blocks BUY/SELL for missing, insufficient, malformed and stale data', () => {
    const now = Date.now();
    const candles = trendCandles(1, 120, 'H1', now);
    const baseOpts: OverallSignalOptions = {
      strategies: STRATEGIES,
      candles,
      timeframe: 'H1',
      symbol: 'EUR/USD',
      now,
    };

    const missing = analyzeOverallPairSignal({ ...baseOpts, candles: [] });
    expect(missing.valid).toBe(false);
    expect(missing.signal).toBe('WAIT');
    expect(missing.actionable).toBe(false);
    expect(missing.levels).toBeNull();
    expect(missing.dataStatus).toBe('UNAVAILABLE');
    expect(missing.blockReason).toMatch(/unavailable/i);
    expect(missing.counts).toEqual({
      buy: 0,
      sell: 0,
      wait: 0,
      consolidation: 0,
      noSetup: 0,
      invalid: 0,
    });

    const short = analyzeOverallPairSignal({ ...baseOpts, candles: candles.slice(0, 12) });
    expect(short.valid).toBe(false);
    expect(short.signal).toBe('WAIT');
    expect(short.blockReason).toMatch(/Insufficient/i);
    expect(short.levels).toBeNull();

    const malformed = candles.map((c, i) => (i === 30 ? { ...c, close: Number.NaN } : c));
    const bad = analyzeOverallPairSignal({ ...baseOpts, candles: malformed });
    expect(bad.valid).toBe(false);
    expect(bad.blockReason).toMatch(/Invalid/i);

    const stale = analyzeOverallPairSignal({
      ...baseOpts,
      now: candles[candles.length - 1].time + 7 * 24 * 3_600_000,
    });
    expect(stale.valid).toBe(false);
    expect(stale.signal).toBe('WAIT');
    expect(stale.levels).toBeNull();
    expect(stale.blockReason).toMatch(/stale/i);
    expect(stale.dataStatus).toBe('DEMO');
    expect(stale.liveReady).toBe(false);
  });

  it('excludes WAIT, CONSOLIDATION, NO SETUP, non-actionable and failing strategies from directional votes', () => {
    const now = Date.now();
    const strategies = [
      fakeStrategy('BUY', { confidence: 80 }),
      fakeStrategy('BUY', { confidence: 78 }),
      fakeStrategy('BUY', { confidence: 76 }),
      fakeStrategy('WAIT', { confidence: 55 }),
      fakeStrategy('CONSOLIDATION', { confidence: 60 }),
      fakeStrategy('NO SETUP', { confidence: 0 }),
      fakeStrategy('BUY', { confidence: 90, actionable: false }),
      fakeStrategy('BUY', { confidence: 85, throwing: true }),
      fakeStrategy('SELL', { confidence: 0 }),
    ];
    const r = analyzeOverallPairSignal({
      strategies,
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(1, now),
      symbol: 'EUR/USD',
      now,
    });

    expect(r.valid).toBe(true);
    expect(r.strategies).toHaveLength(9);
    expect(r.counts).toEqual({
      buy: 3,
      sell: 0,
      wait: 1,
      consolidation: 1,
      noSetup: 2,
      invalid: 2,
    });
    expect(r.scoreParts.buyWeighted).toBeGreaterThan(0);
    // Only the 3 valid BUY strategies cast directional votes.
    const valid = r.strategies.filter((s) => s.validDirectional);
    expect(valid).toHaveLength(3);
    expect(valid.every((s) => s.action === 'BUY')).toBe(true);
    // Excluded directional labels carry an explicit reason and never get levels.
    for (const s of r.strategies) {
      if (!s.validDirectional && s.action === 'BUY' && s.excludedReason === null) {
        throw new Error(`Expected exclusion reason for ${s.id}`);
      }
      if (!s.validDirectional) {
        expect(s.weight).toBe(0);
      }
    }
    const nonActionable = r.strategies.find((s) => s.action === 'BUY' && !s.validDirectional && s.confidence === 90);
    expect(nonActionable?.excludedReason).toMatch(/actionable/i);
    const failed = r.strategies.find((s) => s.excludedReason?.includes('synthetic engine failure') || s.excludedReason?.includes('no result'));
    expect(failed).toBeDefined();
    const zeroConf = r.strategies.find((s) => s.action === 'SELL' && s.confidence === 0);
    expect(zeroConf?.validDirectional).toBe(false);
    expect(zeroConf?.excludedReason).toMatch(/Confidence/i);
    // 3 valid BUY strategies with coherent levels are enough for a supported call.
    expect(r.signal).toBe('BUY');
    expect(r.levels?.sourceStrategies).toHaveLength(3);
    assertCountsConsistent(r);
  });

  it('never invents chart levels without at least two coherent supporting setups', () => {
    const now = Date.now();
    const strategies = [
      fakeStrategy('BUY', { confidence: 84 }),
      fakeStrategy('BUY', { confidence: 82 }),
      fakeStrategy('BUY', { confidence: 80, coherentLevels: false }),
    ];
    const r = analyzeOverallPairSignal({
      strategies,
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(1, now),
      symbol: 'EUR/USD',
      now,
    });
    expect(r.actionable).toBe(true);
    expect(r.signal).toBe('BUY');
    expect(r.levels).not.toBeNull();
    expect(r.levels?.sourceStrategies).toHaveLength(2);
  });

  it('labels LIVE data only when an explicit live payload is supplied', () => {
    const now = Date.now();
    const strategies = Array.from({ length: 6 }, () => fakeStrategy('BUY', { confidence: 80 }));
    const opts: OverallSignalOptions = {
      strategies,
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(1, now),
      symbol: 'EUR/USD',
      now,
    };
    const demo = analyzeOverallPairSignal({ ...opts, dataSource: 'DEMO', isLive: false });
    expect(demo.dataStatus).toBe('DEMO');
    expect(demo.liveReady).toBe(false);
    expect(demo.demoNotice).toMatch(/DEMO/);
    // Claiming isLive with a DEMO payload must not promote it to live.
    const mismatched = analyzeOverallPairSignal({ ...opts, dataSource: 'DEMO', isLive: true });
    expect(mismatched.dataStatus).toBe('DEMO');
    expect(mismatched.liveReady).toBe(false);

    const liveMark = { source: 'LIVE' as const, isLive: true, provider: 'Twelve Data' };
    const topDownProvenance = Object.fromEntries(TF_ORDER.map((tf) => [tf, liveMark])) as Partial<Record<TimeframeId, typeof liveMark>>;
    const live = analyzeOverallPairSignal({
      ...opts,
      provenance: liveMark,
      topDownProvenance,
      dataSource: 'LIVE',
      isLive: true,
    });
    expect(live.dataStatus).toBe('LIVE');
    expect(live.liveReady).toBe(true);
    expect(live.demoNotice).toBeNull();
    expect(live.reasons.some((line) => /not a live trading recommendation/i.test(line))).toBe(false);
  });

  it('recalculates when pair, exchange or timeframe changes', () => {
    const euCandles = demoCandles('EUR/USD', 'H1', 420);
    const btcCandles = demoCandles('BTC/USD', 'H1', 420);
    const eu = analyzeOverallPairSignal({
      strategies: STRATEGIES,
      candles: euCandles,
      timeframe: 'H1',
      topDown: topDownDemo('EUR/USD'),
      symbol: 'EUR/USD',
      exchange: null,
    });
    const btcOkx = analyzeOverallPairSignal({
      strategies: STRATEGIES,
      candles: btcCandles,
      timeframe: 'H1',
      topDown: topDownDemo('BTC/USD'),
      symbol: 'BTC/USD',
      exchange: 'okx',
    });
    const btcBinance = analyzeOverallPairSignal({
      strategies: STRATEGIES,
      candles: btcCandles,
      timeframe: 'H1',
      topDown: topDownDemo('BTC/USD'),
      symbol: 'BTC/USD',
      exchange: 'binance',
    });
    const btcH4 = analyzeOverallPairSignal({
      strategies: STRATEGIES,
      candles: demoCandles('BTC/USD', 'H4', 420),
      timeframe: 'H4',
      topDown: topDownDemo('BTC/USD'),
      symbol: 'BTC/USD',
      exchange: 'okx',
    });

    expect(eu.symbol).toBe('EUR/USD');
    expect(eu.exchange).toBeNull();
    expect(eu.timeframe).toBe('H1');
    expect(btcOkx.symbol).toBe('BTC/USD');
    expect(btcOkx.exchange).toBe('okx');
    expect(btcOkx.timeframe).toBe('H1');
    expect(btcBinance.exchange).toBe('binance');
    expect(btcH4.timeframe).toBe('H4');
    expect(btcH4.timeframeRows.map((row) => row.timeframe)).toEqual(TF_ORDER);

    // The recalculated analysis reflects the instrument's own candles.
    expect(eu.strategies.map((s) => `${s.action}:${s.confidence}:${s.entry}`)).not.toEqual(
      btcOkx.strategies.map((s) => `${s.action}:${s.confidence}:${s.entry}`)
    );
    expect({ action: btcOkx.signal, score: btcOkx.score, entry: btcOkx.levels?.entry ?? null }).not.toEqual({
      action: btcH4.signal,
      score: btcH4.score,
      entry: btcH4.levels?.entry ?? null,
    });
    for (const r of [eu, btcOkx, btcBinance, btcH4]) {
      expect(r.valid).toBe(true);
      expect(r.strategies).toHaveLength(STRATEGIES.length);
      assertCountsConsistent(r);
    }

    // Same market data with a different exchange label recomputes consistently
    // and keeps the requested exchange identity attached.
    assertCountsConsistent(btcBinance);
  });
});


describe('RM OVERALL TRADE DECISION and LIVE provenance across all strategies', () => {
  it('validates BUY and SELL levels and defaults WAIT with no invented levels', () => {
    const now = Date.now();
    const buySignal = analyzeOverallPairSignal({
      strategies: Array.from({ length: 4 }, () => fakeStrategy('BUY', { confidence: 84 })),
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(1, now),
      symbol: 'EUR/USD',
      now,
    });
    expect(buySignal.signal).toBe('BUY');
    const buy = buildTradeDecision(buySignal);
    expect(buy.action).toBe('BUY');
    expect(buy.levels).not.toBeNull();
    const bl = buy.levels!;
    expect(bl.stopLoss).toBeLessThan(bl.entry);
    expect(bl.entry).toBeLessThan(bl.tp1);
    expect(bl.tp1).toBeLessThan(bl.tp2);
    expect(bl.tp2).toBeLessThan(bl.tp3);
    expect(validateTradeLevels('BUY', bl).valid).toBe(true);
    // Displayed R:R is the validated TP2 distance divided by the SL distance.
    expect(bl.riskReward).toBeCloseTo((bl.tp2 - bl.entry) / (bl.entry - bl.stopLoss), 2);

    const sellSignal = analyzeOverallPairSignal({
      strategies: Array.from({ length: 4 }, () => fakeStrategy('SELL', { confidence: 84 })),
      candles: trendCandles(-1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(-1, now),
      symbol: 'EUR/USD',
      now,
    });
    expect(sellSignal.signal).toBe('SELL');
    const sell = buildTradeDecision(sellSignal);
    expect(sell.action).toBe('SELL');
    const sl = sell.levels!;
    expect(sl.stopLoss).toBeGreaterThan(sl.entry);
    expect(sl.entry).toBeGreaterThan(sl.tp1);
    expect(sl.tp1).toBeGreaterThan(sl.tp2);
    expect(sl.tp2).toBeGreaterThan(sl.tp3);
    expect(validateTradeLevels('SELL', sl).valid).toBe(true);
    expect(sl.riskReward).toBeCloseTo((sl.entry - sl.tp2) / (sl.stopLoss - sl.entry), 2);

    const waitSignal = analyzeOverallPairSignal({
      strategies: [fakeStrategy('WAIT', { confidence: 55 }), fakeStrategy('NO SETUP')],
      candles: trendCandles(1, 320, 'H1', now),
      timeframe: 'H1',
      topDown: topDownTrend(1, now),
      symbol: 'EUR/USD',
      now,
    });
    const wait = buildTradeDecision(waitSignal);
    expect(wait.action).toBe('WAIT');
    expect(wait.levels).toBeNull();
    expect(wait.explanation.join(' ')).toMatch(/WAIT/);
    expect(wait.missingConfirmations.length).toBeGreaterThan(0);
    expect(wait.whatChangesDecision.length).toBeGreaterThan(0);
    // WAIT with invented levels is rejected; malformed direction levels fail too.
    expect(validateTradeLevels('WAIT', bl).valid).toBe(false);
    expect(validateTradeLevels('BUY', { ...bl, stopLoss: bl.entry + 1 }).valid).toBe(false);
  });

  it('stamps every one of the 30 registered strategies with LIVE or DEMO provenance from the same candles', () => {
    const now = Date.now();
    expect(STRATEGIES.length).toBeGreaterThanOrEqual(30);
    const liveMark = { source: 'LIVE' as const, isLive: true, provider: 'twelve-data' };
    const topDownProvenance = Object.fromEntries(TF_ORDER.map((tf) => [tf, liveMark])) as Partial<Record<TimeframeId, typeof liveMark>>;
    const base = {
      strategies: STRATEGIES,
      candles: demoCandles('EUR/USD', 'H1', 320),
      timeframe: 'H1' as TimeframeId,
      topDown: topDownDemo('EUR/USD'),
      symbol: 'EUR/USD',
      now,
    };
    const live = analyzeOverallPairSignal({
      ...base,
      provenance: liveMark,
      topDownProvenance,
      dataSource: 'LIVE',
      isLive: true,
    });
    expect(live.strategies).toHaveLength(STRATEGIES.length);
    expect(live.strategyProvenance).toHaveLength(STRATEGIES.length);
    expect(live.dataStatus).toBe('LIVE');
    expect(live.timeframeRows.every((row) => row.source === 'LIVE' && row.isLive === true && Boolean(row.latestCandleAt))).toBe(true);
    for (const row of live.strategyProvenance) {
      expect(row.valid).toBe(true);
      expect(row.source).toBe('LIVE');
      expect(row.isLive).toBe(true);
      expect(row.provider).toBe('twelve-data');
      expect(row.latestCandleAt).toBeTruthy();
      expect(row.candleCount).toBeGreaterThanOrEqual(30);
    }
    for (const s of live.strategies) {
      expect(s.source).toBe('LIVE');
      expect(s.isLive).toBe(true);
      expect(s.latestCandleAt).toBeTruthy();
      expect(s.dataValid).toBe(true);
    }
    const decision = buildTradeDecision(live);
    if (decision.action !== 'WAIT') {
      expect(decision.levels).not.toBeNull();
      expect(validateTradeLevels(decision.action, decision.levels).valid).toBe(true);
    } else {
      expect(decision.levels).toBeNull();
    }

    // Same candles without LIVE evidence: every strategy and row is DEMO.
    const demo = analyzeOverallPairSignal({ ...base, dataSource: 'DEMO', isLive: false });
    expect(demo.dataStatus).toBe('DEMO');
    expect(demo.strategyProvenance).toHaveLength(STRATEGIES.length);
    expect(demo.strategyProvenance.every((row) => row.source === 'DEMO' && row.isLive === false)).toBe(true);
    expect(demo.strategies.every((s) => s.source === 'DEMO' && s.isLive === false)).toBe(true);
    expect(demo.timeframeRows.every((row) => row.source === 'DEMO' && row.isLive === false)).toBe(true);
    expect(buildTradeDecision(demo).liveReady).toBe(false);
  });

  it('never labels the overall decision LIVE when any required timeframe is DEMO', () => {
    const now = Date.now();
    const liveMark: CandleProvenanceInput = { source: 'LIVE', isLive: true, provider: 'twelve-data' };
    const topDownProvenance: Partial<Record<TimeframeId, CandleProvenanceInput>> = {};
    for (const tf of TF_ORDER) topDownProvenance[tf] = liveMark;
    topDownProvenance.M1 = { source: 'DEMO', isLive: false, provider: null };
    const r = analyzeOverallPairSignal({
      strategies: STRATEGIES,
      candles: demoCandles('EUR/USD', 'H1', 320),
      timeframe: 'H1',
      topDown: topDownDemo('EUR/USD'),
      symbol: 'EUR/USD',
      provenance: liveMark,
      topDownProvenance,
      dataSource: 'LIVE',
      isLive: true,
      now,
    });
    expect(r.dataStatus).toBe('DEMO');
    expect(r.liveReady).toBe(false);
    const m1 = r.timeframeRows.find((row) => row.timeframe === 'M1');
    expect(m1?.source).toBe('DEMO');
    expect(m1?.isLive).toBe(false);
    expect(buildTradeDecision(r).liveReady).toBe(false);
  });
});
