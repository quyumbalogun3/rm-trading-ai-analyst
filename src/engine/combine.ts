// "Combine 5 Strategies" engine.
// Runs five independently selected strategies on the SAME candle series and
// returns:
//   - one individual result per strategy (its own real engine run + drawings)
//   - a single combined BUY / SELL / WAIT verdict built from their votes
//   - agreements, disagreements and confirmation conditions
//   - merged, colour-tagged chart drawings that avoid duplicate clutter
// The combined verdict is WITHHELD (signal = false) whenever the data is
// missing, stale, insufficient or any of the five strategies cannot be
// evaluated. All of this runs on whatever candles it is given; DEMO data stays
// labelled as DEMO through the caller's source metadata.

import type {
  Action,
  Candle,
  ChartLevels,
  ChartStructure,
  Marker,
  StrategyDefinition,
  TimeframeId,
  Zone,
} from './types';
import { runStrategy, type StrategyRun } from './analysis';
import {
  allDrawingsVisible,
  buildStrategyAnnotations,
  isStructureVisible,
  type DrawingVisibility,
  type StrategyAnnotations,
} from './annotations';
// Timeframe lengths in minutes (mirrors shared/timeframes.js without pulling JS into the engine).
const TF_MINUTES: Record<TimeframeId, number> = { M1: 1, M5: 5, M15: 15, M30: 30, H1: 60, H4: 240, D1: 1440, W1: 10080 };

/** Five clearly distinguishable colours for slots S1..S5 on the dark chart. */
export const STRATEGY_COLORS = [
  '#f2c14e', // gold
  '#43b7ff', // electric blue
  '#ff7ad9', // magenta
  '#8ee34b', // lime
  '#ff8a4c', // orange
] as const;

export const STRATEGY_TAGS = ['S1', 'S2', 'S3', 'S4', 'S5'] as const;

export const MIN_COMBINE_CANDLES = 60;
/** Candles older than this many intervals mean the series is stale. */
const STALE_AFTER_INTERVALS = 3;

export interface CombineOptions {
  timeframe: TimeframeId;
  /** Selected instrument, recorded for provenance/debugging. */
  symbol?: string;
  /** Explicit stale flag from the data provider, if available. */
  stale?: boolean;
  /** Injectable clock for deterministic tests. */
  now?: number;
}

export type CombinedVote = 'BUY' | 'SELL' | 'WAIT';

export interface CombinedItem {
  slot: number;
  tag: string;
  color: string;
  strategy: StrategyDefinition;
  run: StrategyRun | null;
  annotations: StrategyAnnotations | null;
  vote: CombinedVote;
  error: string | null;
  drawings: {
    levelLines: number;
    structures: number;
    markers: number;
    zones: number;
  };
}

export interface CombinedChartData {
  levelSets: { tag: string; color: string; levels: ChartLevels }[];
  markers: Marker[];
  structures: ChartStructure[];
  zones: Zone[];
}

export interface CombinedOverall {
  action: CombinedVote;
  /** False when no valid combined signal exists (WAIT or withheld). */
  signal: boolean;
  confidence: number;
  votes: { buy: number; sell: number; wait: number };
  agreeing: string[];
  opposing: string[];
  entry: number | null;
  stopLoss: number | null;
  tp1: number | null;
  tp2: number | null;
  tp3: number | null;
  riskReward: number | null;
}

export interface CombinedResult {
  items: CombinedItem[];
  blocked: boolean;
  blockReason: string | null;
  overall: CombinedOverall;
  agreements: string[];
  disagreements: string[];
  confirmations: string[];
  chart: CombinedChartData;
}

function roundKey(v: number, digits = 5): string {
  return Number.isFinite(v) ? v.toPrecision(digits) : 'na';
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** Validate that candles are present, well-formed, chronological and fresh. */
export function validateCombineCandles(
  candles: Candle[],
  options: CombineOptions
): { ok: boolean; reason: string | null } {
  if (!Array.isArray(candles) || candles.length < MIN_COMBINE_CANDLES) {
    return {
      ok: false,
      reason: `Insufficient data: ${Array.isArray(candles) ? candles.length : 0} candles loaded; at least ${MIN_COMBINE_CANDLES} are required.`,
    };
  }
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (
      !c ||
      !isFiniteNum(c.time) ||
      !isFiniteNum(c.open) ||
      !isFiniteNum(c.high) ||
      !isFiniteNum(c.low) ||
      !isFiniteNum(c.close) ||
      !isFiniteNum(c.volume) ||
      c.high < c.low
    ) {
      return { ok: false, reason: `Missing or invalid candle data at bar ${i}. Reconnect the data source before analysing.` };
    }
    if (i > 0 && c.time <= candles[i - 1].time) {
      return { ok: false, reason: 'Candle series is out of order or contains duplicate timestamps, so it cannot be trusted.' };
    }
  }
  if (options.stale) {
    return { ok: false, reason: 'Market data is flagged as stale. Refresh candles before analysing five strategies.' };
  }
  const intervalMs = (TF_MINUTES[options.timeframe] ?? 60) * 60 * 1000;
  const now = options.now ?? Date.now();
  const lastTime = candles[candles.length - 1].time;
  if (now - lastTime > STALE_AFTER_INTERVALS * intervalMs) {
    const ageIntervals = Math.round((now - lastTime) / intervalMs);
    return {
      ok: false,
      reason: `Market data is stale: the latest candle is ${ageIntervals} intervals old on ${options.timeframe}. Refresh candles before analysing.`,
    };
  }
  return { ok: true, reason: null };
}

function voteOf(run: StrategyRun): CombinedVote {
  const a: Action = run.setup.action;
  if (run.setup.actionable && a === 'BUY') return 'BUY';
  if (run.setup.actionable && a === 'SELL') return 'SELL';
  return 'WAIT';
}

function buildChartData(items: CombinedItem[]): CombinedChartData {
  const levelSets: CombinedChartData['levelSets'] = [];
  const zones: Zone[] = [];
  const markers: Marker[] = [];
  const structures: ChartStructure[] = [];
  const seenZone = new Set<string>();
  const seenMarker = new Set<string>();
  const seenStructure = new Set<string>();
  const structureCountBySlot = new Map<number, number>();

  for (const item of items) {
    const ann = item.annotations;
    if (!ann) continue;
    if (ann.levels && Object.values(ann.levels).some((v) => typeof v === 'number' && Number.isFinite(v))) {
      levelSets.push({ tag: item.tag, color: item.color, levels: ann.levels });
    }
    // Zones: identical structure detected for several strategies is drawn once,
    // tagged with the first strategy that actually uses it.
    for (const z of ann.zones) {
      const key = `${z.kind}|${roundKey(z.low, 4)}|${roundKey(z.high, 4)}`;
      if (seenZone.has(key) || zones.length >= 6) continue;
      seenZone.add(key);
      zones.push({ ...z, color: item.color, tag: item.tag });
    }
    // Structure drawings: dedupe identical drawings across strategies and cap
    // per strategy so the chart stays readable.
    for (const s of ann.structures) {
      const key = `${s.kind}|${roundKey(s.low, 4)}|${roundKey(s.high, 4)}|${s.startIndex}|${s.endIndex}`;
      if (seenStructure.has(key) || structures.length >= 24) continue;
      const perSlot = structureCountBySlot.get(item.slot) ?? 0;
      if (perSlot >= 5) continue;
      seenStructure.add(key);
      structureCountBySlot.set(item.slot, perSlot + 1);
      structures.push({
        ...s,
        id: `${item.tag}-${s.id}`,
        label: `${item.tag} ${s.label}`,
        color: item.color,
      });
    }
    // Markers: only the latest 3 per strategy, with short tags to avoid clutter.
    const recent = [...ann.markers].sort((a, b) => a.index - b.index).slice(-3);
    for (const mk of recent) {
      const key = `${mk.index}|${mk.type}|${roundKey(mk.price, 5)}`;
      if (seenMarker.has(key)) continue;
      seenMarker.add(key);
      markers.push({
        ...mk,
        color: item.color,
        tag: item.tag,
        label: `${item.tag} ${mk.type === 'buy' ? 'BUY' : 'SELL'}`,
      });
    }
  }

  // Keep the most recent structures first so the visible window is informative.
  structures.sort((a, b) => b.endIndex - a.endIndex);
  return { levelSets, markers, structures: structures.slice(0, 16), zones };
}

function slotFromLabel(label?: string, id?: string): string | undefined {
  const fromLabel = /^(S[1-5])\b/.exec(label ?? '');
  if (fromLabel) return fromLabel[1];
  const fromId = /^(S[1-5])-/.exec(id ?? '');
  return fromId ? fromId[1] : undefined;
}

/**
 * Apply the chart's drawing-type ON/OFF controls and the per-slot S1-S5
 * visibility switches to already-analysed Combine 5 drawings. Filtering only
 * hides drawings; it never adds or rewrites any analysis result.
 */
export function filterCombinedChartData(
  chart: CombinedChartData,
  visibility?: Partial<DrawingVisibility>,
  slotVisibility?: Record<string, boolean>
): CombinedChartData {
  const v: DrawingVisibility = { ...allDrawingsVisible(), ...(visibility ?? {}) };
  const slotOn = (tag?: string) => !tag || slotVisibility?.[tag] !== false;
  return {
    levelSets: v.levels ? chart.levelSets.filter((ls) => slotOn(ls.tag)) : [],
    markers: v.levels
      ? chart.markers.filter((m) => slotOn(m.tag ?? slotFromLabel(m.label)))
      : [],
    structures: chart.structures.filter(
      (s) => slotOn(s.tag ?? slotFromLabel(s.label, s.id)) && isStructureVisible(s, v)
    ),
    zones: v.sr ? chart.zones.filter((z) => slotOn(z.tag ?? slotFromLabel(z.label))) : [],
  };
}

function emptyVotes() {
  return { buy: 0, sell: 0, wait: 0 };
}

/** Analyse exactly five distinct strategies on the same candles. */
export function analyzeFiveStrategies(
  strategies: StrategyDefinition[],
  candles: Candle[],
  options: CombineOptions
): CombinedResult {
  if (strategies.length !== 5) {
    throw new Error(`Combine 5 Strategies needs exactly 5 strategies (received ${strategies.length}).`);
  }
  const ids = strategies.map((s) => s.id);
  if (new Set(ids).size !== 5) {
    throw new Error('Each of the five strategy slots must use a different strategy.');
  }

  const items: CombinedItem[] = strategies.map((strategy, slot) => ({
    slot,
    tag: STRATEGY_TAGS[slot],
    color: STRATEGY_COLORS[slot],
    strategy,
    run: null,
    annotations: null,
    vote: 'WAIT' as CombinedVote,
    error: null,
    drawings: { levelLines: 0, structures: 0, markers: 0, zones: 0 },
  }));

  const quality = validateCombineCandles(candles, options);
  if (!quality.ok) {
    return blockedResult(items, quality.reason ?? 'Market data is missing, stale or insufficient.');
  }

  for (const item of items) {
    try {
      const run = runStrategy(item.strategy, candles);
      if (run.warmup > candles.length - 1) {
        item.error = `Needs at least ${run.warmup + 1} candles; ${candles.length} available.`;
        continue;
      }
      const annotations = buildStrategyAnnotations(item.strategy, candles, run, {
        timeframe: options.timeframe,
      });
      item.run = run;
      item.annotations = annotations;
      item.vote = voteOf(run);
      item.drawings = {
        levelLines: annotations.levels ? 5 : 0,
        structures: annotations.structures.length,
        markers: annotations.markers.length,
        zones: annotations.zones.length,
      };
    } catch (err) {
      item.error = err instanceof Error ? err.message : 'Strategy calculation failed.';
    }
  }

  const failed = items.filter((i) => i.error || !i.run);
  if (failed.length) {
    const names = failed.map((i) => `${i.tag} ${i.strategy.name}`).join(', ');
    return blockedResult(items, `Insufficient data for: ${names}. No combined signal was created.`);
  }

  const votes = emptyVotes();
  for (const item of items) {
    if (item.vote === 'BUY') votes.buy += 1;
    else if (item.vote === 'SELL') votes.sell += 1;
    else votes.wait += 1;
  }

  const majority = Math.max(votes.buy, votes.sell);
  const direction: CombinedVote = votes.buy === votes.sell ? 'WAIT' : votes.buy > votes.sell ? 'BUY' : 'SELL';
  // Consensus rule: at least 3 of 5 must agree directionally. Otherwise WAIT.
  const hasMajority = majority >= 3 && direction !== 'WAIT';
  const action: CombinedVote = hasMajority ? direction : 'WAIT';

  const agreeing = items.filter((i) => i.vote === direction && direction !== 'WAIT');
  const opposing = items.filter((i) => (i.vote === 'BUY' || i.vote === 'SELL') && i.vote !== direction);

  let overall: CombinedOverall = {
    action,
    signal: hasMajority,
    confidence: 0,
    votes,
    agreeing: agreeing.map((i) => `${i.tag} ${i.strategy.shortName}`),
    opposing: opposing.map((i) => `${i.tag} ${i.strategy.shortName} (${i.vote})`),
    entry: null,
    stopLoss: null,
    tp1: null,
    tp2: null,
    tp3: null,
    riskReward: null,
  };

  if (hasMajority) {
    const confSum = agreeing.reduce((acc, i) => acc + (i.run?.setup.confidence ?? 0), 0);
    overall.confidence = Math.round(confSum / agreeing.length);
    const withLevels = agreeing
      .map((i) => i.annotations?.levels)
      .filter((l): l is ChartLevels => !!l && isFiniteNum(l.entry) && isFiniteNum(l.stopLoss));
    if (withLevels.length) {
      const avg = (pick: (l: ChartLevels) => number | null | undefined): number | null => {
        const vals = withLevels.map(pick).filter((v): v is number => isFiniteNum(v));
        return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      };
      const entry = avg((l) => l.entry);
      const stopLoss = avg((l) => l.stopLoss);
      overall.entry = entry;
      overall.stopLoss = stopLoss;
      overall.tp1 = avg((l) => l.tp1);
      overall.tp2 = avg((l) => l.tp2);
      overall.tp3 = avg((l) => l.tp3);
      if (entry !== null && stopLoss !== null && overall.tp1 !== null) {
        const risk = Math.abs(entry - stopLoss);
        overall.riskReward = risk > 0 ? Math.abs(overall.tp1 - entry) / risk : null;
      }
    }
  } else {
    const neutral = items.filter((i) => i.vote === 'WAIT');
    const confSum = neutral.reduce((acc, i) => acc + (i.run?.setup.confidence ?? 0), 0);
    overall.confidence = neutral.length ? Math.round(confSum / neutral.length) : 0;
  }

  // ---- Explanations -------------------------------------------------------
  const agreements: string[] = [];
  const disagreements: string[] = [];
  const confirmations: string[] = [];

  const buyNames = items.filter((i) => i.vote === 'BUY').map((i) => `${i.tag} ${i.strategy.shortName}`);
  const sellNames = items.filter((i) => i.vote === 'SELL').map((i) => `${i.tag} ${i.strategy.shortName}`);
  const waitItems = items.filter((i) => i.vote === 'WAIT');

  if (buyNames.length) agreements.push(`Bullish agreement (${buyNames.length}/5): ${buyNames.join(', ')}.`);
  if (sellNames.length) agreements.push(`Bearish agreement (${sellNames.length}/5): ${sellNames.join(', ')}.`);
  if (buyNames.length && sellNames.length) {
    disagreements.push(`Directional conflict: ${buyNames.join(', ')} ${buyNames.length === 1 ? 'is' : 'are'} BUY while ${sellNames.join(', ')} ${sellNames.length === 1 ? 'is' : 'are'} SELL.`);
  }
  if (waitItems.length) {
    disagreements.push(
      `Not confirmed (${waitItems.length}/5): ${waitItems
        .map((i) => `${i.tag} ${i.strategy.shortName} is ${i.vote} (${i.run?.setup.condition ?? 'no trigger'})`)
        .join('; ')}.`
    );
  }

  if (action === 'WAIT') {
    confirmations.push(
      `No combined signal: only ${majority} of 5 strategies ${majority === 1 ? 'agrees' : 'agree'} on a direction. At least 3 of 5 must confirm BUY or SELL.`
    );
  } else {
    confirmations.push(
      `${majority} of 5 strategies confirm ${action}. The combined plan is the average of their entry, stop loss and targets.`
    );
    const remaining = waitItems.length + opposing.length;
    if (remaining > 0) {
      confirmations.push(
        `${remaining} strateg${remaining === 1 ? 'y has' : 'ies have'} not confirmed ${action} yet — treat the setup as stronger if they align on a later close.`
      );
    }
  }
  for (const item of waitItems) {
    const trigger = item.run?.setup.trigger?.trim();
    if (trigger) confirmations.push(`${item.tag} ${item.strategy.shortName}: ${trigger}`);
  }
  if (!confirmations.length) {
    confirmations.push('Wait for the next candle close and re-run Analyse 5 Strategies before acting.');
  }

  return {
    items,
    blocked: false,
    blockReason: null,
    overall,
    agreements: agreements.length ? agreements : ['No directional agreement among the five strategies on this timeframe.'],
    disagreements,
    confirmations,
    chart: buildChartData(items),
  };
}

function blockedResult(items: CombinedItem[], reason: string): CombinedResult {
  const votes = emptyVotes();
  votes.wait = 5;
  return {
    items,
    blocked: true,
    blockReason: reason,
    overall: {
      action: 'WAIT',
      signal: false,
      confidence: 0,
      votes,
      agreeing: [],
      opposing: [],
      entry: null,
      stopLoss: null,
      tp1: null,
      tp2: null,
      tp3: null,
      riskReward: null,
    },
    agreements: [],
    disagreements: [],
    confirmations: [reason, 'No combined BUY or SELL signal was created from this data.'],
    chart: { levelSets: [], markers: [], structures: [], zones: [] },
  };
}
