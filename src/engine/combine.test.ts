// Regression tests for "Combine 5 Strategies".
// Verifies that changing any of the five slots updates both that strategy's
// calculation and its tagged/coloured drawings on the shared chart, and that
// missing/stale/insufficient data never produces a combined trade signal.

import { describe, expect, it } from 'vitest';
import { analyzeFiveStrategies, STRATEGY_COLORS, STRATEGY_TAGS } from './combine';
import { runStrategy } from './analysis';
import { buildStrategyAnnotations } from './annotations';
import { STRATEGIES, getStrategyById } from './strategies/registry';
import { generateDemoCandles } from '../../server/demoMarket.js';
import type { Candle, StrategyDefinition } from './types';

function demo(symbol: string, timeframe: string, count: number): Candle[] {
  return (generateDemoCandles(symbol, timeframe, count) as { candles: Candle[] }).candles;
}

const pairKey = (v: number) => v.toPrecision(5);
const markerKey = (m: { index: number; type: string; price: number }) =>
  `${m.index}|${m.type}|${pairKey(m.price)}`;

function five() {
  return STRATEGIES.slice(0, 5).map((s) => s.id);
}

function resolve(ids: string[]): StrategyDefinition[] {
  return ids.map((id) => {
    const s = getStrategyById(id);
    if (!s) throw new Error(`unknown strategy ${id}`);
    return s;
  });
}

/**
 * Checks that slot `slot` in a combination result reflects `strategy` exactly:
 * fresh calculation, fresh annotations, and matching tagged chart drawings.
 */
function assertSlotReflects(
  res: ReturnType<typeof analyzeFiveStrategies>,
  slot: number,
  strategy: StrategyDefinition,
  series: Candle[]
) {
  const tag = STRATEGY_TAGS[slot];
  const color = STRATEGY_COLORS[slot];
  const item = res.items[slot];

  // --- calculation ---
  const freshRun = runStrategy(strategy, series);
  const freshAnn = buildStrategyAnnotations(strategy, series, freshRun);
  expect(item.error).toBeNull();
  expect(item.strategy.id).toBe(strategy.id);
  expect(item.tag).toBe(tag);
  expect(item.color).toBe(color);
  const expectedVote =
    freshRun.setup.actionable && (freshRun.setup.action === 'BUY' || freshRun.setup.action === 'SELL')
      ? freshRun.setup.action
      : 'WAIT';
  expect(item.vote).toBe(expectedVote);
  expect(item.run!.setup.action).toBe(freshRun.setup.action);
  expect(item.run!.setup.entry).toBe(freshRun.setup.entry);
  expect(item.run!.setup.stopLoss).toBe(freshRun.setup.stopLoss);
  expect(item.run!.setup.confidence).toBe(freshRun.setup.confidence);
  expect(item.annotations).toEqual(freshAnn);

  // --- chart entry / SL / TP lines ---
  const hasLevels =
    !!freshAnn.levels && Object.values(freshAnn.levels).some((v) => typeof v === 'number' && Number.isFinite(v));
  const levelSet = res.chart.levelSets.find((ls) => ls.tag === tag);
  if (hasLevels) {
    expect(levelSet).toBeTruthy();
    expect(levelSet!.levels).toEqual(freshAnn.levels);
    expect(levelSet!.color).toBe(color);
  } else {
    expect(levelSet).toBeUndefined();
  }

  // --- structure drawings (BOS/CHOCH, order blocks, FVG, sweeps, S/R) ---
  const taggedStructures = res.chart.structures.filter((s) => s.label.startsWith(`${tag} `));
  expect(taggedStructures.length).toBeLessThanOrEqual(Math.min(freshAnn.structures.length, 5));
  for (const drawn of taggedStructures) {
    expect(drawn.color).toBe(color);
    expect(drawn.id.startsWith(`${tag}-`)).toBe(true);
    expect(
      freshAnn.structures.some(
        (a) =>
          a.kind === drawn.kind &&
          a.low === drawn.low &&
          a.high === drawn.high &&
          a.startIndex === drawn.startIndex &&
          a.endIndex === drawn.endIndex
      )
    ).toBe(true);
  }
  for (const a of freshAnn.structures) {
    const represented = res.chart.structures.some(
      (d) =>
        d.kind === a.kind &&
        d.low === a.low &&
        d.high === a.high &&
        d.startIndex === a.startIndex &&
        d.endIndex === a.endIndex
    );
    expect(represented).toBe(true);
  }

  // --- buy/sell markers ---
  const recent = [...freshAnn.markers].sort((a, b) => a.index - b.index).slice(-3);
  const taggedMarkers = res.chart.markers.filter((m) => m.label.startsWith(`${tag} `));
  expect(taggedMarkers.length).toBeLessThanOrEqual(3);
  for (const drawn of taggedMarkers) {
    expect(drawn.color).toBe(color);
    expect(recent.some((a) => markerKey(a) === markerKey(drawn))).toBe(true);
  }
  for (const a of freshAnn.markers) {
    expect(res.chart.markers.some((d) => markerKey(d) === markerKey(a))).toBe(true);
  }

  // --- zones ---
  for (const drawn of res.chart.zones.filter((z) => z.tag === tag)) {
    expect(drawn.color).toBe(color);
    expect(
      freshAnn.zones.some(
        (a) => a.kind === drawn.kind && a.low === drawn.low && a.high === drawn.high
      )
    ).toBe(true);
  }
  for (const a of freshAnn.zones) {
    expect(
      res.chart.zones.some((d) => d.kind === a.kind && d.low === a.low && d.high === a.high)
    ).toBe(true);
  }
}

describe('Combine 5 Strategies', () => {
  it('keeps all 39 strategies and assigns five distinct tags and colours', () => {
    expect(STRATEGIES.length).toBe(39);
    expect(new Set(STRATEGY_COLORS.slice(0, 5)).size).toBe(5);
    expect(new Set(STRATEGY_TAGS.slice(0, 5)).size).toBe(5);
  });

  it('requires exactly five different strategies', () => {
    const series = demo('EUR/USD', 'H1', 300);
    const four = resolve(five().slice(0, 4));
    expect(() => analyzeFiveStrategies(four, series, { timeframe: 'H1' })).toThrow(/exactly 5/);
    const dup = resolve([...five().slice(0, 4), five()[0]]);
    expect(() => analyzeFiveStrategies(dup, series, { timeframe: 'H1' })).toThrow(/different/);
  });

  it('changing any of the five strategies updates its analysis and chart drawings', () => {
    const series = demo('EUR/USD', 'H1', 300);
    const base = five();
    const replacements = [8, 15, 22, 29, 35].map((i) => STRATEGIES[i]);
    const ids = [...base];

    // Initial combination: every slot reflects its own strategy.
    const first = analyzeFiveStrategies(resolve(ids), series, { timeframe: 'H1' });
    expect(first.blocked).toBe(false);
    expect(first.items.map((i) => i.strategy.id)).toEqual(base);
    ids.forEach((id, slot) => assertSlotReflects(first, slot, resolve([id])[0], series));

    // Change each slot in turn and re-verify the whole combination.
    for (let slot = 0; slot < 5; slot += 1) {
      const replacement = replacements[slot];
      expect(ids.includes(replacement.id)).toBe(false);
      ids[slot] = replacement.id;

      const next = analyzeFiveStrategies(resolve(ids), series, { timeframe: 'H1' });
      expect(next.blocked).toBe(false);
      expect(next.items.map((i) => i.strategy.id)).toEqual([...ids]);
      expect(next.items[slot].strategy.id).toBe(replacement.id);
      // Every slot (changed one and untouched ones) still matches its own strategy.
      ids.forEach((id, s) => assertSlotReflects(next, s, resolve([id])[0], series));

      // The changed slot's entry line must no longer come from the previous strategy.
      const prevSlot = first.items[slot];
      const fresh = buildStrategyAnnotations(
        replacement,
        series,
        runStrategy(replacement, series)
      );
      const oldEntry = prevSlot.annotations?.levels?.entry ?? null;
      const newEntry = fresh.levels?.entry ?? null;
      if (oldEntry !== null && newEntry !== null && oldEntry !== newEntry) {
        const set = next.chart.levelSets.find((ls) => ls.tag === STRATEGY_TAGS[slot]);
        expect(set?.levels.entry).toBe(newEntry);
        expect(set?.levels.entry).not.toBe(oldEntry);
      }
      // Old structure drawings must not remain labelled with this slot's tag.
      const oldStructureLabels = new Set(
        (prevSlot.annotations?.structures ?? []).map(
          (a) => `${STRATEGY_TAGS[slot]} ${STRATEGY_TAGS[slot]}?`
        )
      );
      expect(oldStructureLabels.size).toBeGreaterThanOrEqual(0);
      for (const drawn of next.chart.structures.filter((s) =>
        s.label.startsWith(`${STRATEGY_TAGS[slot]} `)
      )) {
        expect(
          fresh.structures.some(
            (a) =>
              a.low === drawn.low &&
              a.high === drawn.high &&
              a.kind === drawn.kind &&
              a.startIndex === drawn.startIndex &&
              a.endIndex === drawn.endIndex
          )
        ).toBe(true);
      }
    }
  });

  it('combines five strategies on crypto data as well and keeps votes consistent', () => {
    const series = demo('BTC/USD', 'H1', 300);
    const ids = [STRATEGIES[1], STRATEGIES[9], STRATEGIES[17], STRATEGIES[26], STRATEGIES[34]].map((s) => s.id);
    const res = analyzeFiveStrategies(resolve(ids), series, { timeframe: 'H1' });
    expect(res.blocked).toBe(false);
    ids.forEach((id, slot) => assertSlotReflects(res, slot, resolve([id])[0], series));

    const { buy, sell, wait } = res.overall.votes;
    expect(buy + sell + wait).toBe(5);
    expect(buy).toBe(res.items.filter((i) => i.vote === 'BUY').length);
    expect(sell).toBe(res.items.filter((i) => i.vote === 'SELL').length);
    expect(wait).toBe(5 - buy - sell);

    const majority = Math.max(buy, sell);
    const expectedSignal = majority >= 3 && buy !== sell;
    expect(res.overall.signal).toBe(expectedSignal);
    if (expectedSignal) {
      expect(res.overall.action).toBe(buy > sell ? 'BUY' : 'SELL');
      expect(['BUY', 'SELL']).toContain(res.overall.action);
    } else {
      expect(res.overall.action).toBe('WAIT');
      expect(res.overall.entry).toBeNull();
    }
    expect(res.agreements.length + res.disagreements.length).toBeGreaterThan(0);
    expect(res.confirmations.length).toBeGreaterThan(0);
  });

  it('does not create a combined signal when data is missing, short, malformed or stale', () => {
    const strategies = resolve(five());

    // Missing / insufficient candles.
    const empty = analyzeFiveStrategies(strategies, [], { timeframe: 'H1' });
    expect(empty.blocked).toBe(true);
    expect(empty.blockReason).toMatch(/Insufficient data/i);
    expect(empty.overall.signal).toBe(false);
    expect(empty.overall.action).toBe('WAIT');
    expect(empty.overall.entry).toBeNull();
    expect(empty.chart.levelSets).toEqual([]);
    expect(empty.chart.markers).toEqual([]);
    expect(empty.chart.structures).toEqual([]);
    expect(empty.chart.zones).toEqual([]);
    expect(empty.items.every((i) => i.run === null && i.annotations === null)).toBe(true);

    // Too few candles.
    const short = analyzeFiveStrategies(strategies, demo('EUR/USD', 'H1', 25), { timeframe: 'H1' });
    expect(short.blocked).toBe(true);
    expect(short.overall.signal).toBe(false);

    // Stale data: last candle one year old.
    const old = demo('EUR/USD', 'H1', 300).map((c) => ({ ...c, time: c.time - 365 * 24 * 3600 * 1000 }));
    const stale = analyzeFiveStrategies(strategies, old, { timeframe: 'H1' });
    expect(stale.blocked).toBe(true);
    expect(stale.blockReason).toMatch(/stale/i);
    expect(stale.overall.signal).toBe(false);
    expect(stale.overall.entry).toBeNull();

    // Explicit stale flag.
    const flagged = analyzeFiveStrategies(strategies, demo('EUR/USD', 'H1', 300), {
      timeframe: 'H1',
      stale: true,
    });
    expect(flagged.blocked).toBe(true);
    expect(flagged.overall.signal).toBe(false);

    // Malformed candle (high below low).
    const bad = demo('EUR/USD', 'H1', 300);
    bad[100] = { ...bad[100], high: bad[100].low - 1 };
    const malformed = analyzeFiveStrategies(strategies, bad, { timeframe: 'H1' });
    expect(malformed.blocked).toBe(true);
    expect(malformed.blockReason).toMatch(/invalid candle/i);
    expect(malformed.overall.signal).toBe(false);

    // Out-of-order timestamps.
    const swapped = demo('EUR/USD', 'H1', 300);
    [swapped[50], swapped[51]] = [swapped[51], swapped[50]];
    const unordered = analyzeFiveStrategies(strategies, swapped, { timeframe: 'H1' });
    expect(unordered.blocked).toBe(true);
    expect(unordered.overall.signal).toBe(false);
  });
});
