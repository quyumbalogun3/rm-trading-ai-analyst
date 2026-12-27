// Strategy-driven chart annotations.
//
// Given the selected strategy, its own analysis result (runStrategy) and the
// candle series, this module returns ONLY the drawings that are relevant to
// that strategy category and supported by the data:
//   - Entry / stop loss / TP1 / TP2 / TP3 from the strategy's current setup
//   - Support & resistance zones (swing structure)
//   - Supply / demand zones and order blocks (impulse + base detection)
//   - Fair value gaps (3-candle imbalance detection)
//   - BOS / CHOCH (swing break detection with trend state)
//   - Liquidity sweeps (wick beyond swing, close back inside)
// No drawing is fabricated: if the detector finds nothing, nothing is drawn.

import type {
  Candle,
  ChartLevels,
  ChartStructure,
  ChartStructureKind,
  Direction,
  Marker,
  StrategyDefinition,
  StrategySetup,
  Zone,
} from './types';
import type { StrategyRun } from './analysis';

export interface StrategyAnnotations {
  levels: ChartLevels | null;
  markers: Marker[];
  zones: Zone[];
  structures: ChartStructure[];
  /** Human-readable list of what is actually drawn right now. */
  legend: string[];
}

interface DrawingPlan {
  sr: boolean;
  supplyDemand: boolean;
  orderBlock: boolean;
  fvg: boolean;
  bosChoch: boolean;
  liquiditySweep: boolean;
}

const CATEGORY_PLANS: Record<string, DrawingPlan> = {
  // Trend followers read continuation structure: S/R, breaks and imbalances.
  Trend: { sr: true, supplyDemand: false, orderBlock: true, fvg: true, bosChoch: true, liquiditySweep: false },
  // Mean-reversion oscillators trade reactions from zones / gaps.
  Oscillator: { sr: true, supplyDemand: true, orderBlock: false, fvg: true, bosChoch: false, liquiditySweep: false },
  // Breakout engines rely on ranges, blocks, breaks and stop hunts.
  Breakout: { sr: true, supplyDemand: true, orderBlock: true, fvg: true, bosChoch: true, liquiditySweep: true },
  // Volume engines confirm moves at S/R and order blocks / gaps.
  Volume: { sr: true, supplyDemand: false, orderBlock: true, fvg: true, bosChoch: false, liquiditySweep: false },
};

export function drawingPlanFor(strategy: StrategyDefinition): DrawingPlan {
  return CATEGORY_PLANS[strategy.category] ?? CATEGORY_PLANS.Trend;
}

/** Build ordered entry / SL / TP1 / TP2 / TP3 levels from an actionable setup. */
export function buildTradeLevels(setup: StrategySetup): ChartLevels | null {
  if (!setup.actionable) return null;
  if (setup.action !== 'BUY' && setup.action !== 'SELL') return null;
  const { entry, stopLoss } = setup;
  if (entry === null || stopLoss === null || !Number.isFinite(entry) || !Number.isFinite(stopLoss)) return null;
  const risk = Math.abs(entry - stopLoss);
  if (!(risk > 0)) return null;

  const dir: 1 | -1 = setup.action === 'BUY' ? 1 : -1;
  // Guard against inconsistent engine output rather than draw misleading lines.
  if (dir === 1 && stopLoss >= entry) return null;
  if (dir === -1 && stopLoss <= entry) return null;

  const at = (r: number) => entry + dir * risk * r;
  const tp1 = at(1);
  let tp2 = setup.takeProfit;
  if (tp2 === null || !Number.isFinite(tp2) || (tp2 - tp1) * dir <= 1e-12) tp2 = at(1.5);
  let tp3 = at(2);
  if ((tp3 - tp2) * dir <= 1e-12) tp3 = tp2 + dir * risk;
  const direction: Direction = dir === 1 ? 'long' : 'short';

  return {
    entry,
    stopLoss,
    takeProfit: setup.takeProfit,
    tp1,
    tp2,
    tp3,
    direction,
  };
}

const RECENT_WINDOW = 180;

function clampIndex(i: number, n: number): number {
  return Math.max(0, Math.min(n - 1, i));
}

/**
 * Detect market structure from the supplied candles. Detectors are pure and
 * deterministic so the same series always produces the same drawings.
 */
export function detectStructures(candles: Candle[], plan: DrawingPlan): ChartStructure[] {
  const n = candles.length;
  if (n < 20) return [];
  const start = Math.max(4, n - RECENT_WINDOW);
  const avgBody =
    candles
      .slice(start)
      .reduce((s, c) => s + Math.abs(c.close - c.open), 0) /
    Math.max(1, n - start);

  const maxFor: Record<ChartStructureKind, number> = {
    support: 4,
    resistance: 4,
    supply: 2,
    demand: 2,
    order_block: 3,
    fvg: 4,
    bos: 3,
    choch: 3,
    liquidity_sweep: 3,
  };
  const buckets = new Map<ChartStructureKind, ChartStructure[]>();
  const add = (s: ChartStructure) => {
    const list = buckets.get(s.kind) ?? [];
    if (list.length >= maxFor[s.kind]) return;
    // Prevent near-duplicate drawings of the same kind.
    const dup = list.some(
      (x) => Math.abs(x.low - s.low) < avgBody * 0.15 && Math.abs(x.high - s.high) < avgBody * 0.15 && Math.abs(x.startIndex - s.startIndex) < 8
    );
    if (dup) return;
    list.push(s);
    buckets.set(s.kind, list);
  };

  // ---- order blocks + supply / demand zones from impulse candles ----------
  for (let i = start + 2; i < n - 1; i += 1) {
    const prev = candles[i];
    const impulse = candles[i + 1];
    const body = Math.abs(impulse.close - impulse.open);
    if (body < avgBody * 1.45) continue;
    const bull = impulse.close > impulse.open;

    if (plan.orderBlock) {
      const opposite = bull ? prev.close < prev.open : prev.close > prev.open;
      if (opposite) {
        const low = Math.min(prev.open, prev.close, prev.low);
        const high = Math.max(prev.open, prev.close, prev.high);
        if (high - low > 0) {
          add({
            id: `ob-${i}`,
            kind: 'order_block',
            low,
            high,
            startIndex: i,
            endIndex: Math.min(n - 1, i + 14),
            label: bull ? 'Bull OB' : 'Bear OB',
            bias: bull ? 'bullish' : 'bearish',
          });
        }
      }
    }

    if (plan.supplyDemand && i >= start + 2 && body >= avgBody * 1.8) {
      // Tight 3-candle base immediately before the impulse = supply/demand.
      const base = candles.slice(i - 2, i + 1);
      const baseLow = Math.min(...base.map((c) => c.low));
      const baseHigh = Math.max(...base.map((c) => c.high));
      if (baseHigh - baseLow > 0 && baseHigh - baseLow < avgBody * 3.6) {
        add({
          id: `sd-${i}`,
          kind: bull ? 'demand' : 'supply',
          low: baseLow,
          high: baseHigh,
          startIndex: i - 2,
          endIndex: Math.min(n - 1, i + 16),
          label: bull ? 'Demand' : 'Supply',
          bias: bull ? 'bullish' : 'bearish',
        });
      }
    }
  }

  // ---- fair value gaps (3-candle imbalance) ------------------------------
  if (plan.fvg) {
    for (let i = start + 2; i < n; i += 1) {
      const a = candles[i - 2];
      const c = candles[i];
      let gapLow = 0;
      let gapHigh = 0;
      let bias: 'bullish' | 'bearish' | null = null;
      if (a.high < c.low) {
        gapLow = a.high;
        gapHigh = c.low;
        bias = 'bullish';
      } else if (a.low > c.high) {
        gapLow = c.high;
        gapHigh = a.low;
        bias = 'bearish';
      }
      if (!bias || !(gapHigh > gapLow)) continue;
      // End the box when price trades back through the gap midpoint.
      const mid = (gapLow + gapHigh) / 2;
      let endIndex = Math.min(n - 1, i + 20);
      for (let j = i + 1; j < n; j += 1) {
        const bar = candles[j];
        if (bias === 'bullish' ? bar.low <= mid : bar.high >= mid) {
          endIndex = j;
          break;
        }
      }
      add({
        id: `fvg-${i}`,
        kind: 'fvg',
        low: gapLow,
        high: gapHigh,
        startIndex: i - 2,
        endIndex,
        label: bias === 'bullish' ? 'FVG ↑' : 'FVG ↓',
        bias,
      });
    }
  }

  // ---- BOS / CHOCH --------------------------------------------------------
  if (plan.bosChoch) {
    const look = 2;
    const events: { type: 'bos' | 'choch'; level: number; startIndex: number; endIndex: number; bias: 'bullish' | 'bearish' }[] = [];
    let lastHigh: { index: number; price: number } | null = null;
    let lastLow: { index: number; price: number } | null = null;
    let trend: 'bullish' | 'bearish' | null = null;
    for (let i = start; i < n; i += 1) {
      const confirm = i - look;
      if (confirm - look >= 0 && confirm + look < n) {
        const w = candles.slice(confirm - look, confirm + look + 1);
        const mid = candles[confirm];
        if (w.every((c) => c.high <= mid.high) && w.some((c) => c !== mid)) {
          lastHigh = { index: confirm, price: mid.high };
        }
        if (w.every((c) => c.low >= mid.low) && w.some((c) => c !== mid)) {
          lastLow = { index: confirm, price: mid.low };
        }
      }
      const bar = candles[i];
      if (lastHigh && bar.close > lastHigh.price) {
        const type = trend === 'bearish' ? 'choch' : 'bos';
        events.push({ type, level: lastHigh.price, startIndex: lastHigh.index, endIndex: i, bias: 'bullish' });
        trend = 'bullish';
        lastHigh = null;
      } else if (lastLow && bar.close < lastLow.price) {
        const type = trend === 'bullish' ? 'choch' : 'bos';
        events.push({ type, level: lastLow.price, startIndex: lastLow.index, endIndex: i, bias: 'bearish' });
        trend = 'bearish';
        lastLow = null;
      }
    }
    for (const e of events.slice(-6)) {
      add({
        id: `${e.type}-${e.endIndex}-${e.bias}`,
        kind: e.type,
        low: e.level,
        high: e.level,
        startIndex: e.startIndex,
        endIndex: e.endIndex,
        label: `${e.type === 'bos' ? 'BOS' : 'CHOCH'} ${e.bias === 'bullish' ? '↑' : '↓'}`,
        bias: e.bias,
      });
    }
  }

  // ---- liquidity sweeps (wick beyond swing, close back inside) ------------
  if (plan.liquiditySweep) {
    let lastHighSwing = -1;
    let lastLowSwing = -1;
    let lastSweepIndex = -10;
    for (let i = start + 2; i < n; i += 1) {
      if (i - lastSweepIndex < 5) {
        // still update swings below, just skip detection this bar
      }
      const priorHigh = Math.max(...candles.slice(Math.max(0, i - 12), i).map((c) => c.high));
      const priorLow = Math.min(...candles.slice(Math.max(0, i - 12), i).map((c) => c.low));
      const bar = candles[i];
      const sweptHigh = bar.high > priorHigh && bar.close < priorHigh;
      const sweptLow = bar.low < priorLow && bar.close > priorLow;
      if (!sweptHigh && !sweptLow) continue;
      if (i - lastSweepIndex < 5) continue;
      lastSweepIndex = i;
      const level = sweptHigh ? priorHigh : priorLow;
      const startIndex = Math.max(start, i - 12);
      if (sweptHigh) {
        lastHighSwing = i;
        add({
          id: `sweep-${i}-h`,
          kind: 'liquidity_sweep',
          low: level,
          high: level,
          startIndex,
          endIndex: i,
          label: 'Sweep ↑',
          bias: 'bearish',
        });
      } else {
        lastLowSwing = i;
        add({
          id: `sweep-${i}-l`,
          kind: 'liquidity_sweep',
          low: level,
          high: level,
          startIndex,
          endIndex: i,
          label: 'Sweep ↓',
          bias: 'bullish',
        });
      }
    }
    void lastHighSwing;
    void lastLowSwing;
  }

  // Return chronological, most-recent-last within each kind.
  const ordered: ChartStructure[] = [];
  const kinds: ChartStructureKind[] = ['supply', 'demand', 'order_block', 'fvg', 'bos', 'choch', 'liquidity_sweep'];
  for (const k of kinds) {
    const list = buckets.get(k);
    if (list) ordered.push(...list.sort((a, b) => a.startIndex - b.startIndex));
  }
  return ordered;
}

const STRUCTURE_LABELS: Record<ChartStructureKind, string> = {
  support: 'Support',
  resistance: 'Resistance',
  supply: 'Supply zone',
  demand: 'Demand zone',
  order_block: 'Order block',
  fvg: 'Fair value gap',
  bos: 'BOS',
  choch: 'CHOCH',
  liquidity_sweep: 'Liquidity sweep',
};

/** Build all chart drawings for the selected strategy and its own analysis. */
export function buildStrategyAnnotations(
  strategy: StrategyDefinition,
  candles: Candle[],
  run: StrategyRun
): StrategyAnnotations {
  const plan = drawingPlanFor(strategy);
  const levels = buildTradeLevels(run.setup);
  const zones = plan.sr ? run.zones : [];
  const structures = detectStructures(candles, plan);
  const markers = run.markers;

  const legend: string[] = [];
  if (levels) {
    legend.push('Entry', 'Stop Loss', 'TP1', 'TP2', 'TP3');
  }
  if (zones.length) legend.push('Support & Resistance');
  const seen = new Set<string>();
  for (const s of structures) {
    if (seen.has(s.kind)) continue;
    seen.add(s.kind);
    const label = STRUCTURE_LABELS[s.kind];
    if (!legend.includes(label)) legend.push(label);
  }
  if (markers.length) legend.push('Strategy signals');

  return {
    levels,
    markers,
    zones,
    structures,
    legend,
  };
}
