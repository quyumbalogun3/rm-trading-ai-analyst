// Shared helpers for the 30 independent strategy engines.

import type { Action, Candle, Direction, Marker, MaybeNum, Metric, PreparedStrategy, StrategySetup, Zone } from '../types';
import { pivots } from '../indicators';

/** Round a price to sensible FX precision based on magnitude. */
export function roundPrice(value: number): number {
  const a = Math.abs(value);
  if (a >= 1000) return Number(value.toFixed(2));
  if (a >= 100) return Number(value.toFixed(3));
  if (a >= 10) return Number(value.toFixed(4));
  return Number(value.toFixed(5));
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function lastNum(arr: MaybeNum[], index: number, fallback = NaN): number {
  const v = arr[index];
  return v === null || v === undefined || !Number.isFinite(v) ? fallback : v;
}

export function lastNonNull(arr: number[], index: number): number | null {
  for (let i = Math.min(index, arr.length - 1); i >= 0; i -= 1) {
    if (Number.isFinite(arr[i])) return arr[i];
  }
  return null;
}

export function fmtNum(v: MaybeNum | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

export function pct(v: number): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
}

export function buildSetup(input: {
  action: Action;
  direction: Direction;
  entry?: MaybeNum;
  stopLoss?: MaybeNum;
  takeProfit?: MaybeNum;
  confidence: number;
  condition: string;
  reasons: string[];
  metrics?: Metric[];
  trigger?: string;
}): StrategySetup {
  const actionable = input.action === 'BUY' || input.action === 'SELL';
  let entry = input.entry ?? null;
  let stopLoss = input.stopLoss ?? null;
  let takeProfit = input.takeProfit ?? null;

  entry = entry !== null ? roundPrice(entry) : null;
  stopLoss = stopLoss !== null ? roundPrice(stopLoss) : null;
  takeProfit = takeProfit !== null ? roundPrice(takeProfit) : null;

  let riskReward: number | null = null;
  if (entry !== null && stopLoss !== null && takeProfit !== null && Math.abs(entry - stopLoss) > 0) {
    riskReward = Number((Math.abs(takeProfit - entry) / Math.abs(entry - stopLoss)).toFixed(2));
  }

  return {
    action: input.action,
    direction: input.direction,
    actionable,
    confidence: clamp(Math.round(input.confidence), 0, 100),
    entry,
    stopLoss,
    takeProfit,
    riskReward,
    condition: input.condition,
    reasons: input.reasons,
    metrics: input.metrics ?? [],
    trigger: input.trigger,
  };
}

/** Long setup with ATR-based protective stop and R-multiple target. */
export function longSetup(
  entry: number,
  atrValue: number,
  stopAtrMult: number,
  targetR: number,
  opts: Omit<Parameters<typeof buildSetup>[0], 'direction' | 'entry' | 'stopLoss' | 'takeProfit'>
): StrategySetup {
  const risk = Math.max(atrValue * stopAtrMult, entry * 1e-7);
  return buildSetup({
    ...opts,
    direction: 'long',
    entry,
    stopLoss: entry - risk,
    takeProfit: entry + risk * targetR,
  });
}

export function shortSetup(
  entry: number,
  atrValue: number,
  stopAtrMult: number,
  targetR: number,
  opts: Omit<Parameters<typeof buildSetup>[0], 'direction' | 'entry' | 'stopLoss' | 'takeProfit'>
): StrategySetup {
  const risk = Math.max(atrValue * stopAtrMult, entry * 1e-7);
  return buildSetup({
    ...opts,
    direction: 'short',
    entry,
    stopLoss: entry + risk,
    takeProfit: entry - risk * targetR,
  });
}

export function noSetup(reason: string, metrics: Metric[] = [], condition = 'Insufficient data'): StrategySetup {
  return buildSetup({
    action: 'NO SETUP',
    direction: 'neutral',
    confidence: 0,
    condition,
    reasons: [reason],
    metrics,
  });
}

/** Collects historical BUY/SELL markers by scanning the strategy's own evaluate(). */
export function collectMarkers(
  prepared: PreparedStrategy,
  candles: Candle[],
  fromIndex: number,
  maxMarkers = 14,
  stride = 1
): Marker[] {
  const markers: Marker[] = [];
  const start = Math.max(prepared.warmup, fromIndex);
  for (let i = start; i < candles.length; i += Math.max(1, stride)) {
    const res = prepared.evaluate(i);
    if (res.action === 'BUY' || res.action === 'SELL') {
      markers.push({
        index: i,
        type: res.action === 'BUY' ? 'buy' : 'sell',
        price: candles[i].low,
        label: `${res.action} ${res.confidence}%`,
      });
    }
  }
  return markers.slice(-maxMarkers);
}

/** Classic swing-based support/resistance zones derived from pivot clusters. */
export function detectZones(candles: Candle[], lookback = 120): Zone[] {
  const n = candles.length;
  if (n < 20) return [];
  const start = Math.max(0, n - lookback);
  const slice = candles.slice(start);
  const pv = pivots(slice, 3, 3);
  if (pv.length === 0) return [];
  const atrApprox = candles.slice(-14).reduce((a, c) => a + (c.high - c.low), 0) / Math.min(14, n);
  const tolerance = Math.max(atrApprox * 0.5, (slice[slice.length - 1].close || 1) * 1e-6);

  const clusters: { price: number; kind: 'support' | 'resistance'; count: number }[] = [];
  for (const p of pv) {
    const kind = p.kind === 'high' ? 'resistance' : 'support';
    const found = clusters.find((c) => c.kind === kind && Math.abs(c.price - p.price) <= tolerance);
    if (found) {
      found.price = (found.price * found.count + p.price) / (found.count + 1);
      found.count += 1;
    } else {
      clusters.push({ price: p.price, kind, count: 1 });
    }
  }

  const lastClose = slice[slice.length - 1].close;
  const halfWidth = Math.max(tolerance * 0.45, atrApprox * 0.3);
  return clusters
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)
    .sort((a, b) => a.price - b.price)
    .map((c, idx) => {
      const side = c.price <= lastClose ? 'support' : 'resistance';
      return {
        low: c.price - halfWidth,
        high: c.price + halfWidth,
        label: `S${idx + 1} ${c.price.toFixed(2)} (${c.count} touches, ${side})`,
        kind: c.kind,
      } satisfies Zone;
    });
}

/** True when close has moved outside the previous bar's range by a margin. */
export function breaksHigh(candles: Candle[], i: number, refHigh: number, margin = 0): boolean {
  if (i < 1) return false;
  return candles[i].close > refHigh + margin;
}

export function breaksLow(candles: Candle[], i: number, refLow: number, margin = 0): boolean {
  if (i < 1) return false;
  return candles[i].close < refLow - margin;
}

/** Average of an ATR series near the given index with a safe fallback. */
export function atrAt(atrSeries: MaybeNum[], i: number, fallback?: number): number {
  const v = atrSeries[i];
  if (v !== null && v !== undefined && Number.isFinite(v) && v > 0) return v;
  if (fallback !== undefined && fallback > 0) return fallback;
  return 0.0005;
}

export function conditionFromAdx(adxValue: number, volatilityPct = 0): string {
  if (adxValue >= 25) return volatilityPct > 1.2 ? 'Strong trend / high volatility' : 'Trending';
  if (adxValue < 16) return 'Consolidation / quiet';
  return 'Transitional / weak trend';
}

export function trendWord(v: number): string {
  return v > 0 ? 'bullish' : v < 0 ? 'bearish' : 'flat';
}

export function highest(arr: number[]): number {
  return arr.reduce((a, b) => Math.max(a, b), -Infinity);
}

export function lowest(arr: number[]): number {
  return arr.reduce((a, b) => Math.min(a, b), Infinity);
}
