// Regression tests for strategy-driven chart annotations and crypto demo data.
// Every strategy is evaluated through the same path the strategy analysis page
// uses (runStrategy -> buildStrategyAnnotations) so a broken selection-to-chart
// link fails the suite.

import { describe, expect, it } from 'vitest';
import { STRATEGIES } from './strategies/registry';
import { runStrategy } from './analysis';
import {
  DRAWING_CONTROLS,
  allDrawingsVisible,
  buildStrategyAnnotations,
  drawingPlanFor,
  filterStrategyAnnotations,
  structureLegendLabel,
} from './annotations';
import { generateDemoCandles, summarizeDemoQuote } from '../../server/demoMarket.js';
import { PAIRS, getPair, getPairsByGroup } from '../../shared/pairs.js';
import type { Candle } from './types';

function demo(symbol: string, timeframe: string, count: number): Candle[] {
  return (generateDemoCandles(symbol, timeframe, count) as { candles: Candle[] }).candles;
}

const ALLOWED_KINDS = new Set([
  'support',
  'resistance',
  'supply',
  'demand',
  'order_block',
  'fvg',
  'bos',
  'choch',
  'liquidity_sweep',
]);

describe('strategy chart annotations', () => {
  it('produces drawings for every one of the 30 strategies on a forex and a crypto pair', () => {
    const series = {
      'EUR/USD': demo('EUR/USD', 'H1', 420),
      'BTC/USD': demo('BTC/USD', 'H1', 420),
    };
    for (const [symbol, candles] of Object.entries(series)) {
      for (const strategy of STRATEGIES) {
        const run = runStrategy(strategy, candles);
        const ann = buildStrategyAnnotations(strategy, candles, run);
        // Every selection must put something on the chart: trade levels, S/R
        // zones, structural drawings or strategy markers.
        const drawingCount = ann.structures.length + ann.zones.length + ann.markers.length + (ann.levels ? 1 : 0);
        expect(drawingCount, `${symbol} ${strategy.id} produced no chart drawings`).toBeGreaterThan(0);
        expect(ann.legend.length, `${symbol} ${strategy.id} has no legend`).toBeGreaterThan(0);

        for (const s of ann.structures) {
          expect(ALLOWED_KINDS.has(s.kind), `${strategy.id} invalid structure ${s.kind}`).toBe(true);
          expect(s.startIndex).toBeGreaterThanOrEqual(0);
          expect(s.endIndex).toBeGreaterThanOrEqual(s.startIndex);
          expect(s.endIndex).toBeLessThan(candles.length);
          expect(Number.isFinite(s.high)).toBe(true);
          expect(Number.isFinite(s.low)).toBe(true);
          expect(s.high).toBeGreaterThanOrEqual(s.low);
        }
      }
    }
  });

  it('only emits levels for actionable setups and orders entry, stop loss and TP1-3 correctly', () => {
    const candles = demo('EUR/USD', 'H1', 420);
    for (const strategy of STRATEGIES) {
      const run = runStrategy(strategy, candles);
      const ann = buildStrategyAnnotations(strategy, candles, run);
      if (run.setup.actionable && (run.setup.action === 'BUY' || run.setup.action === 'SELL')) {
        expect(ann.levels, strategy.id).not.toBeNull();
        const l = ann.levels!;
        expect([l.entry, l.stopLoss, l.tp1, l.tp2, l.tp3].every((v) => typeof v === 'number')).toBe(true);
        if (run.setup.action === 'BUY') {
          expect(l.stopLoss!).toBeLessThan(l.entry!);
          expect(l.tp1!).toBeGreaterThan(l.entry!);
          expect(l.tp2!).toBeGreaterThanOrEqual(l.tp3 === l.tp2 ? l.tp2! : l.tp1!);
          expect(l.tp3!).toBeGreaterThanOrEqual(l.tp1!);
        } else {
          expect(l.stopLoss!).toBeGreaterThan(l.entry!);
          expect(l.tp1!).toBeLessThan(l.entry!);
          expect(l.tp3!).toBeLessThanOrEqual(l.tp1!);
        }
        for (const label of ['Entry', 'Stop Loss', 'TP1', 'TP2', 'TP3']) {
          expect(ann.legend).toContain(label);
        }
      } else {
        expect(ann.levels, `${strategy.id} is not actionable but has trade levels`).toBeNull();
      }
    }
  });

  it('keeps drawings deterministic and restricts structure kinds to the strategy category plan', () => {
    const candles = demo('GBP/USD', 'H1', 420);
    for (const strategy of STRATEGIES) {
      const run = runStrategy(strategy, candles);
      const a = buildStrategyAnnotations(strategy, candles, run);
      const b = buildStrategyAnnotations(strategy, candles, run);
      expect(a.structures).toEqual(b.structures);
      expect(a.zones).toEqual(b.zones);

      const plan = drawingPlanFor(strategy);
      const kinds = new Set(a.structures.map((s) => s.kind));
      if (!plan.bosChoch) {
        expect(kinds.has('bos')).toBe(false);
        expect(kinds.has('choch')).toBe(false);
      }
      if (!plan.fvg) expect(kinds.has('fvg')).toBe(false);
      if (!plan.liquiditySweep) expect(kinds.has('liquidity_sweep')).toBe(false);
      if (!plan.orderBlock) expect(kinds.has('order_block')).toBe(false);
      if (!plan.supplyDemand) {
        expect(kinds.has('supply')).toBe(false);
        expect(kinds.has('demand')).toBe(false);
      }
      if (!plan.sr) expect(a.zones).toHaveLength(0);
    }
  });
});

describe('chart drawing visibility and provenance', () => {
  it('exposes the ten independent chart drawing controls with the exact requested labels and order', () => {
    expect(DRAWING_CONTROLS.map((c) => c.label)).toEqual([
      'Bullish FVG',
      'Bearish FVG',
      'BOS',
      'CHOCH',
      'Supply Zone',
      'Demand Zone',
      'Order Blocks',
      'Liquidity Sweeps',
      'Support & Resistance',
      'Entry / Stop Loss / Take Profit',
    ]);
    expect(DRAWING_CONTROLS).toHaveLength(10);
  });

  it('labels every drawing with its originating strategy and timeframe, and keeps newest drawings', () => {
    const candles = demo('EUR/USD', 'H1', 420);
    const strategy = STRATEGIES.find((s) => drawingPlanFor(s).fvg)!;
    const run = runStrategy(strategy, candles);
    const ann = buildStrategyAnnotations(strategy, candles, run, { timeframe: 'H1' });
    for (const s of ann.structures) {
      expect(s.timeframe).toBe('H1');
      expect(s.strategyId).toBe(strategy.id);
      expect(s.strategy).toBe(strategy.name);
    }
    // Current analysis levels are never hidden by the recency window.
    if (ann.levels) {
      expect(ann.structures.every((s) => s.endIndex <= candles.length - 1)).toBe(true);
      // Drawings shown must include recent ones near the live edge.
      expect(ann.structures.length).toBeGreaterThan(0);
      expect(Math.max(...ann.structures.map((s) => s.endIndex))).toBeGreaterThan(candles.length - 60);
    }
  });

  it('hides only the selected drawing layers without inventing drawings', () => {
    const candles = demo('EUR/USD', 'H1', 420);
    for (const strategy of STRATEGIES) {
      const run = runStrategy(strategy, candles);
      const ann = buildStrategyAnnotations(strategy, candles, run, { timeframe: 'M15' });
      const none = Object.fromEntries(Object.keys(allDrawingsVisible()).map((k) => [k, false])) as Record<string, boolean>;
      const hidden = filterStrategyAnnotations(ann, none as never);
      expect(hidden.structures).toEqual([]);
      expect(hidden.zones).toEqual([]);
      expect(hidden.markers).toEqual([]);
      expect(hidden.levels).toBeNull();
      expect(hidden.legend).toEqual([]);

      // Only FVG layers visible: no BOS/CHOCH/zone/level drawings, only FVG structures.
      const fvgOnly = filterStrategyAnnotations(ann, {
        ...allDrawingsVisible(),
        bos: false,
        choch: false,
        supply: false,
        demand: false,
        orderBlock: false,
        liquiditySweep: false,
        sr: false,
        levels: false,
      });
      expect(fvgOnly.structures.every((s) => s.kind === 'fvg')).toBe(true);
      expect(fvgOnly.zones).toEqual([]);
      expect(fvgOnly.levels).toBeNull();
      expect(fvgOnly.structures.length).toBeLessThanOrEqual(ann.structures.filter((s) => s.kind === 'fvg').length);

      // Flip BOS off only: any structure kinds present must exclude BOS.
      const noBos = filterStrategyAnnotations(ann, { ...allDrawingsVisible(), bos: false });
      expect(noBos.structures.some((s) => s.kind === 'bos')).toBe(false);
      expect(noBos.structures.length + noBos.zones.length).toBeLessThanOrEqual(ann.structures.length + ann.zones.length);
    }
  });

  it('provides readable direction-aware legend labels', () => {
    expect(structureLegendLabel({ kind: 'fvg', bias: 'bullish' })).toBe('Bullish FVG');
    expect(structureLegendLabel({ kind: 'fvg', bias: 'bearish' })).toBe('Bearish FVG');
    expect(structureLegendLabel({ kind: 'bos', bias: 'bearish' })).toMatch(/BOS/i);
    expect(structureLegendLabel({ kind: 'choch', bias: 'bullish' })).toMatch(/CHOCH/i);
    expect(structureLegendLabel({ kind: 'supply' })).toMatch(/Supply/i);
    expect(structureLegendLabel({ kind: 'demand' })).toMatch(/Demand/i);
  });
});

describe('crypto instruments (demo data)', () => {
  it('lists crypto pairs with USD quotes, digits and pip sizes', () => {
    const crypto = getPairsByGroup('crypto') as { symbol: string; digits: number; pipSize: number }[];
    expect(crypto.length).toBeGreaterThanOrEqual(6);
    const symbols = crypto.map((p) => p.symbol);
    for (const expected of ['BTC/USD', 'ETH/USD', 'SOL/USD', 'XRP/USD']) expect(symbols).toContain(expected);
    for (const p of crypto) {
      expect(getPair(p.symbol)).toBe(p);
      expect(p.digits).toBeGreaterThan(0);
      expect(p.pipSize).toBeGreaterThan(0);
    }
    expect(new Set(PAIRS.map((p: { symbol: string }) => p.symbol)).size).toBe(PAIRS.length);
  });

  it('generates labelled DEMO candles and quotes for crypto pairs', () => {
    const payload = generateDemoCandles('BTC/USD', 'H1', 120) as { source: string; isLive: boolean; candles: Candle[] };
    expect(payload.source).toBe('DEMO');
    expect(payload.isLive).toBe(false);
    expect(payload.candles).toHaveLength(120);
    for (const c of payload.candles) {
      expect(c.high).toBeGreaterThanOrEqual(Math.max(c.open, c.close));
      expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
    }
    const quote = summarizeDemoQuote('BTC/USD') as { source: string; isLive: boolean; last: number };
    expect(quote.source).toBe('DEMO');
    expect(quote.isLive).toBe(false);
    expect(Number.isFinite(quote.last)).toBe(true);
  });
});
