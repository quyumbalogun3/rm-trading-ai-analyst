// Regression tests for "Combine 5 Strategies".
// Verifies that changing any of the five slots updates both that strategy's
// calculation and its tagged/coloured drawings on the shared chart, and that
// missing/stale/insufficient data never produces a combined trade signal.

import { describe, expect, it } from 'vitest';
import { analyzeFiveStrategies, filterCombinedChartData, STRATEGY_COLORS, STRATEGY_TAGS } from './combine';
import { allDrawingsVisible } from './annotations';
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

const sameStructure = (
  a: { kind: string; low: number; high: number; startIndex: number; endIndex: number },
  b: { kind: string; low: number; high: number; startIndex: number; endIndex: number }
) =>
  a.kind === b.kind &&
  a.low === b.low &&
  a.high === b.high &&
  a.startIndex === b.startIndex &&
  a.endIndex === b.endIndex;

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
  series: Candle[],
  timeframe = 'H1'
) {
  const tag = STRATEGY_TAGS[slot];
  const color = STRATEGY_COLORS[slot];
  const item = res.items[slot];

  // --- calculation ---
  const freshRun = runStrategy(strategy, series);
  const freshAnn = buildStrategyAnnotations(strategy, series, freshRun, { timeframe });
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
  // Tagged drawings must come only from the CURRENT strategy in this slot.
  const taggedStructures = res.chart.structures.filter((s) => s.label.startsWith(`${tag} `));
  expect(taggedStructures.length).toBeLessThanOrEqual(Math.min(freshAnn.structures.length, 5));
  for (const drawn of taggedStructures) {
    expect(drawn.color).toBe(color);
    expect(drawn.id.startsWith(`${tag}-`)).toBe(true);
    expect(freshAnn.structures.some((a) => sameStructure(a, drawn))).toBe(true);
  }
  // Clutter control: per-strategy cap of 5, a 16-drawing chart cap and
  // de-duplication of identical drawings across strategies. Within those
  // documented limits, the strategy's drawings must appear on the chart.
  const sharedStructure = (a: (typeof freshAnn.structures)[number]) =>
    res.items.some(
      (other) =>
        other.slot !== slot && (other.annotations?.structures ?? []).some((b) => sameStructure(a, b))
    );
  const chartStructureFull = res.chart.structures.length >= 16;
  freshAnn.structures.slice(0, 5).forEach((a) => {
    const represented = res.chart.structures.some((d) => sameStructure(a, d));
    expect(represented || sharedStructure(a) || chartStructureFull).toBe(true);
  });

  // --- buy/sell markers (latest 3 per strategy, identical ones drawn once) ---
  const recent = [...freshAnn.markers].sort((a, b) => a.index - b.index).slice(-3);
  const taggedMarkers = res.chart.markers.filter((m) => (m.label ?? '').startsWith(`${tag} `));
  expect(taggedMarkers.length).toBeLessThanOrEqual(3);
  for (const drawn of taggedMarkers) {
    expect(drawn.color).toBe(color);
    expect(drawn.label ?? '').toMatch(new RegExp(`^${tag} (BUY|SELL)$`));
    expect(recent.some((a) => markerKey(a) === markerKey(drawn))).toBe(true);
  }
  for (const a of recent) {
    expect(res.chart.markers.some((d) => markerKey(d) === markerKey(a))).toBe(true);
  }

  // --- zones (identical zones drawn once, at most 6 on the chart) ---
  for (const drawn of res.chart.zones.filter((z) => z.tag === tag)) {
    expect(drawn.color).toBe(color);
    expect(
      freshAnn.zones.some(
        (a) => a.kind === drawn.kind && a.low === drawn.low && a.high === drawn.high
      )
    ).toBe(true);
  }
  const chartZonesFull = res.chart.zones.length >= 6;
  freshAnn.zones.forEach((a) => {
    const represented = res.chart.zones.some(
      (d) => d.kind === a.kind && d.low === a.low && d.high === a.high
    );
    const shared = res.items.some(
      (other) =>
        other.slot !== slot &&
        (other.annotations?.zones ?? []).some(
          (b) => b.kind === a.kind && b.low === a.low && b.high === a.high
        )
    );
    expect(represented || shared || chartZonesFull).toBe(true);
  });
}

describe('Combine 5 Strategies', () => {
  it('uses every strategy already in the app (30 in the registry) and assigns five distinct tags and colours', () => {
    expect(STRATEGIES.length).toBe(30);
    expect(new Set(STRATEGIES.map((s) => s.id)).size).toBe(STRATEGIES.length);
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
    // Freeze the clock inside both the Asian and London breakout windows so the
    // session-based replacement strategies behave the same regardless of run time.
    const realNow = Date.now;
    Date.now = () => Date.parse('2026-12-27T10:30:00.000Z');
    try {
    const series = demo('EUR/USD', 'H1', 300);
    const base = five();
    const replacements = [7, 16, 17, 18, 21].map((i) => STRATEGIES[i]);
    // All five replacements produce entry/SL/TP lines, so the chart must show
    // their line sets changing colour-tagged slot by slot.
    replacements.forEach((s) =>
      expect(s.id).toBeTruthy()
    );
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
      expect(fresh.levels).toBeTruthy();
      const set = next.chart.levelSets.find((ls) => ls.tag === STRATEGY_TAGS[slot]);
      expect(set?.levels).toEqual(fresh.levels);
      expect(set?.color).toBe(STRATEGY_COLORS[slot]);
      const oldEntry = prevSlot.annotations?.levels?.entry ?? null;
      const newEntry = fresh.levels?.entry ?? null;
      if (oldEntry !== null && newEntry !== null && oldEntry !== newEntry) {
        expect(set?.levels.entry).toBe(newEntry);
        expect(set?.levels.entry).not.toBe(oldEntry);
      }
      // Old structure drawings must not remain labelled with this slot's tag.
      for (const drawn of next.chart.structures.filter((s) =>
        s.label.startsWith(`${STRATEGY_TAGS[slot]} `)
      )) {
        expect(fresh.structures.some((a) => sameStructure(a, drawn))).toBe(true);
      }
      // Any tag used on the chart must belong to the current five strategies.
      const activeTags = new Set<string>(STRATEGY_TAGS.slice(0, 5));
      next.chart.levelSets.forEach((ls) => expect(activeTags.has(ls.tag)).toBe(true));
      next.chart.markers.forEach((m) => {
        const t = (m.label ?? '').slice(0, 2);
        expect(activeTags.has(t)).toBe(true);
      });
      next.chart.structures.forEach((s) => {
        const t = (s.label ?? '').slice(0, 2);
        expect(activeTags.has(t)).toBe(true);
      });
    }
    } finally {
      Date.now = realNow;
    }
  });

  it('combines five strategies on crypto data as well and keeps votes consistent', () => {
    const series = demo('BTC/USD', 'H1', 300);
    const ids = [STRATEGIES[1], STRATEGIES[8], STRATEGIES[16], STRATEGIES[21], STRATEGIES[25]].map((s) => s.id);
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


describe('Combine 5 drawing visibility controls', () => {
  it('hides individual S1-S5 drawings and individual drawing layers without inventing drawings', () => {
    const strategies = resolve(five());
    const series = demo('EUR/USD', 'H1', 420);
    const res = analyzeFiveStrategies(strategies, series, { timeframe: 'H1' });
    expect(res.blocked).toBe(false);
    expect(res.chart.structures.length + res.chart.zones.length + res.chart.markers.length).toBeGreaterThan(0);

    for (const tag of STRATEGY_TAGS) {
      const hidden = filterCombinedChartData(res.chart, allDrawingsVisible(), { ...Object.fromEntries(STRATEGY_TAGS.map((t) => [t, true])), [tag]: false });
      for (const s of hidden.structures) expect(s.tag ?? (s.label ?? '').slice(0, 2)).not.toBe(tag);
      for (const z of hidden.zones) expect(z.tag ?? (z.label ?? '').slice(0, 2)).not.toBe(tag);
      for (const ls of hidden.levelSets) expect(ls.tag).not.toBe(tag);
      for (const m of hidden.markers) expect(m.tag ?? (m.label ?? '').slice(0, 2)).not.toBe(tag);
      expect(hidden.structures.length).toBeLessThanOrEqual(res.chart.structures.length);
    }

    const noStructuresAtAll = filterCombinedChartData(res.chart, {
      ...allDrawingsVisible(), bos: false, choch: false, fvgBullish: false, fvgBearish: false,
      supply: false, demand: false, orderBlock: false, liquiditySweep: false, levels: false,
    });
    expect(noStructuresAtAll.levelSets).toEqual([]);
    expect(noStructuresAtAll.markers).toEqual([]);
    expect(noStructuresAtAll.structures.every((s) => s.kind === 'support' || s.kind === 'resistance')).toBe(true);

    const allOff = filterCombinedChartData(res.chart, {
      ...allDrawingsVisible(), bos: false, choch: false, fvgBullish: false, fvgBearish: false,
      supply: false, demand: false, orderBlock: false, liquiditySweep: false, sr: false, levels: false,
    });
    expect(allOff.structures).toEqual([]);
    expect(allOff.zones).toEqual([]);
    expect(allOff.markers).toEqual([]);
    expect(allOff.levelSets).toEqual([]);
  });
});
