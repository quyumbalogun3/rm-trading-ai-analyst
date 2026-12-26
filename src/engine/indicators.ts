// Pure technical-indicator library. Every function returns arrays aligned to the
// input index (leading values are null while an indicator is warming up).

import type { Candle, MaybeNum } from './types';

const EMPTY = null as MaybeNum;

function firstValid(values: MaybeNum[]): number {
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] !== null && Number.isFinite(values[i] as number)) return i;
  }
  return -1;
}

export function smaNullable(values: MaybeNum[], period: number): MaybeNum[] {
  const out: MaybeNum[] = new Array(values.length).fill(EMPTY);
  const first = firstValid(values);
  if (first < 0 || period <= 0) return out;
  const valid: number[] = [];
  for (let i = first; i < values.length; i += 1) valid.push(values[i] as number);
  if (valid.length < period) return out;
  let sum = 0;
  for (let j = 0; j < valid.length; j += 1) {
    sum += valid[j];
    if (j >= period) sum -= valid[j - period];
    if (j >= period - 1) out[first + j] = sum / period;
  }
  return out;
}

export function sma(values: number[], period: number): MaybeNum[] {
  return smaNullable(values, period);
}

export function emaNullable(values: MaybeNum[], period: number): MaybeNum[] {
  const out: MaybeNum[] = new Array(values.length).fill(EMPTY);
  const first = firstValid(values);
  if (first < 0 || period <= 0) return out;
  const valid: number[] = [];
  for (let i = first; i < values.length; i += 1) valid.push(values[i] as number);
  if (valid.length < period) return out;
  let seed = 0;
  for (let j = 0; j < period; j += 1) seed += valid[j];
  seed /= period;
  out[first + period - 1] = seed;
  const k = 2 / (period + 1);
  let prev = seed;
  for (let j = period; j < valid.length; j += 1) {
    prev = valid[j] * k + prev * (1 - k);
    out[first + j] = prev;
  }
  return out;
}

export function ema(values: number[], period: number): MaybeNum[] {
  return emaNullable(values, period);
}

export function closes(candles: Candle[]): number[] {
  return candles.map((c) => c.close);
}

export function rsi(values: number[], period = 14): MaybeNum[] {
  const out: MaybeNum[] = new Array(values.length).fill(EMPTY);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  const rsiAt = (g: number, l: number) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
  out[period] = rsiAt(avgGain, avgLoss);
  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = rsiAt(avgGain, avgLoss);
  }
  return out;
}

function trueRanges(candles: Candle[]): number[] {
  const tr: number[] = new Array(candles.length).fill(0);
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (i === 0) {
      tr[i] = c.high - c.low;
    } else {
      const pc = candles[i - 1].close;
      tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
    }
  }
  return tr;
}

export function atr(candles: Candle[], period = 14): MaybeNum[] {
  const out: MaybeNum[] = new Array(candles.length).fill(EMPTY);
  if (candles.length <= period) return out;
  const tr = trueRanges(candles);
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += tr[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < candles.length; i += 1) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

function wilderSmooth(values: number[], period: number): MaybeNum[] {
  const out: MaybeNum[] = new Array(values.length).fill(EMPTY);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += values[i];
  let prev = sum;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i += 1) {
    prev = prev - prev / period + values[i];
    out[i] = prev;
  }
  return out;
}

export interface AdxResult {
  adx: MaybeNum[];
  plusDI: MaybeNum[];
  minusDI: MaybeNum[];
}

export function adx(candles: Candle[], period = 14): AdxResult {
  const n = candles.length;
  const adxOut: MaybeNum[] = new Array(n).fill(EMPTY);
  const plusDI: MaybeNum[] = new Array(n).fill(EMPTY);
  const minusDI: MaybeNum[] = new Array(n).fill(EMPTY);
  if (n <= period * 2) return { adx: adxOut, plusDI, minusDI };
  const tr = trueRanges(candles);
  const plusDM: number[] = new Array(n).fill(0);
  const minusDM: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i += 1) {
    const up = candles[i].high - candles[i - 1].high;
    const down = candles[i - 1].low - candles[i].low;
    plusDM[i] = up > down && up > 0 ? up : 0;
    minusDM[i] = down > up && down > 0 ? down : 0;
  }
  const sTR = wilderSmooth(tr, period);
  const sPlus = wilderSmooth(plusDM, period);
  const sMinus = wilderSmooth(minusDM, period);
  const dx: MaybeNum[] = new Array(n).fill(EMPTY);
  for (let i = period - 1; i < n; i += 1) {
    const t = sTR[i];
    const p = sPlus[i];
    const m = sMinus[i];
    if (t === null || p === null || m === null || t === 0) continue;
    const pdi = (100 * p) / t;
    const mdi = (100 * m) / t;
    plusDI[i] = pdi;
    minusDI[i] = mdi;
    const denom = pdi + mdi;
    dx[i] = denom === 0 ? 0 : (100 * Math.abs(pdi - mdi)) / denom;
  }
  const firstDx = firstValid(dx);
  if (firstDx >= 0) {
    const smoothed = emaNullable(dx, period);
    for (let i = 0; i < n; i += 1) {
      const v = smoothed[i];
      if (v !== null) adxOut[i] = v;
    }
  }
  return { adx: adxOut, plusDI, minusDI };
}

export interface MacdResult {
  macd: MaybeNum[];
  signal: MaybeNum[];
  histogram: MaybeNum[];
}

export function macd(values: number[], fast = 12, slow = 26, signalPeriod = 9): MacdResult {
  const fastE = ema(values, fast);
  const slowE = ema(values, slow);
  const macdLine: MaybeNum[] = values.map((_, i) =>
    fastE[i] !== null && slowE[i] !== null ? (fastE[i] as number) - (slowE[i] as number) : null
  );
  const signal = emaNullable(macdLine, signalPeriod);
  const histogram: MaybeNum[] = values.map((_, i) =>
    macdLine[i] !== null && signal[i] !== null ? (macdLine[i] as number) - (signal[i] as number) : null
  );
  return { macd: macdLine, signal, histogram };
}

export interface BollingerResult {
  middle: MaybeNum[];
  upper: MaybeNum[];
  lower: MaybeNum[];
  bandwidth: MaybeNum[];
  /** Rolling standard deviation of close over the period. */
  stdDev: MaybeNum[];
}

export function bollinger(values: number[], period = 20, mult = 2): BollingerResult {
  const n = values.length;
  const middle = sma(values, period);
  const upper: MaybeNum[] = new Array(n).fill(EMPTY);
  const lower: MaybeNum[] = new Array(n).fill(EMPTY);
  const bandwidth: MaybeNum[] = new Array(n).fill(EMPTY);
  const stdDev: MaybeNum[] = new Array(n).fill(EMPTY);
  for (let i = period - 1; i < n; i += 1) {
    const mid = middle[i];
    if (mid === null) continue;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j += 1) variance += (values[j] - mid) ** 2;
    const sd = Math.sqrt(variance / period);
    stdDev[i] = sd;
    upper[i] = mid + mult * sd;
    lower[i] = mid - mult * sd;
    bandwidth[i] = mid === 0 ? 0 : ((upper[i] as number) - (lower[i] as number)) / mid;
  }
  return { middle, upper, lower, bandwidth, stdDev };
}

export interface StochResult {
  k: MaybeNum[];
  d: MaybeNum[];
}

export function stochastic(candles: Candle[], kPeriod = 14, kSmooth = 3, dPeriod = 3): StochResult {
  const n = candles.length;
  const rawK: MaybeNum[] = new Array(n).fill(EMPTY);
  for (let i = kPeriod - 1; i < n; i += 1) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j += 1) {
      hh = Math.max(hh, candles[j].high);
      ll = Math.min(ll, candles[j].low);
    }
    rawK[i] = hh === ll ? 50 : ((candles[i].close - ll) / (hh - ll)) * 100;
  }
  const k = smaNullable(rawK, kSmooth);
  const d = smaNullable(k, dPeriod);
  return { k, d };
}

export function cci(candles: Candle[], period = 20): MaybeNum[] {
  const n = candles.length;
  const out: MaybeNum[] = new Array(n).fill(EMPTY);
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const mean = sma(tp, period);
  for (let i = period - 1; i < n; i += 1) {
    const m = mean[i];
    if (m === null) continue;
    let dev = 0;
    for (let j = i - period + 1; j <= i; j += 1) dev += Math.abs(tp[j] - m);
    dev /= period;
    out[i] = dev === 0 ? 0 : (tp[i] - m) / (0.015 * dev);
  }
  return out;
}

export function williamsR(candles: Candle[], period = 14): MaybeNum[] {
  const n = candles.length;
  const out: MaybeNum[] = new Array(n).fill(EMPTY);
  for (let i = period - 1; i < n; i += 1) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j += 1) {
      hh = Math.max(hh, candles[j].high);
      ll = Math.min(ll, candles[j].low);
    }
    out[i] = hh === ll ? -50 : ((hh - candles[i].close) / (hh - ll)) * -100;
  }
  return out;
}

export function roc(values: number[], period = 12): MaybeNum[] {
  const out: MaybeNum[] = new Array(values.length).fill(EMPTY);
  for (let i = period; i < values.length; i += 1) {
    const base = values[i - period];
    out[i] = base === 0 ? 0 : ((values[i] - base) / base) * 100;
  }
  return out;
}

export interface PsarResult {
  values: MaybeNum[];
  trends: (1 | -1 | null)[];
}

export function psar(candles: Candle[], step = 0.02, maxStep = 0.2): PsarResult {
  const n = candles.length;
  const values: MaybeNum[] = new Array(n).fill(EMPTY);
  const trends: (1 | -1 | null)[] = new Array(n).fill(null);
  if (n < 2) return { values, trends };

  let uptrend = candles[1].close >= candles[0].close;
  let af = step;
  let ep = uptrend ? Math.max(candles[0].high, candles[1].high) : Math.min(candles[0].low, candles[1].low);
  let sar = uptrend ? Math.min(candles[0].low, candles[1].low) : Math.max(candles[0].high, candles[1].high);

  values[0] = sar;
  trends[0] = uptrend ? 1 : -1;

  for (let i = 1; i < n; i += 1) {
    sar = sar + af * (ep - sar);
    if (uptrend) {
      sar = Math.min(sar, candles[i - 1].low);
      if (i >= 2) sar = Math.min(sar, candles[i - 2].low);
      if (candles[i].low < sar) {
        uptrend = false;
        sar = ep;
        ep = candles[i].low;
        af = step;
      } else if (candles[i].high > ep) {
        ep = candles[i].high;
        af = Math.min(maxStep, af + step);
      }
    } else {
      sar = Math.max(sar, candles[i - 1].high);
      if (i >= 2) sar = Math.max(sar, candles[i - 2].high);
      if (candles[i].high > sar) {
        uptrend = true;
        sar = ep;
        ep = candles[i].high;
        af = step;
      } else if (candles[i].low < ep) {
        ep = candles[i].low;
        af = Math.min(maxStep, af + step);
      }
    }
    values[i] = sar;
    trends[i] = uptrend ? 1 : -1;
  }
  return { values, trends };
}

export function rollingVwap(candles: Candle[], period = 20): MaybeNum[] {
  const n = candles.length;
  const out: MaybeNum[] = new Array(n).fill(EMPTY);
  for (let i = period - 1; i < n; i += 1) {
    let pv = 0;
    let v = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const c = candles[j];
      const tp = (c.high + c.low + c.close) / 3;
      const vol = Math.max(1, c.volume);
      pv += tp * vol;
      v += vol;
    }
    out[i] = v === 0 ? null : pv / v;
  }
  return out;
}

/** Aggregate consecutive bars into higher-timeframe candles (factor = bars per group). */
export function resample(candles: Candle[], factor: number): Candle[] {
  if (factor <= 1) return candles;
  const out: Candle[] = [];
  for (let i = 0; i < candles.length; i += factor) {
    const group = candles.slice(i, i + factor);
    if (group.length < Math.min(factor, 8)) break;
    out.push({
      time: group[0].time,
      open: group[0].open,
      high: Math.max(...group.map((c) => c.high)),
      low: Math.min(...group.map((c) => c.low)),
      close: group[group.length - 1].close,
      volume: group.reduce((a, c) => a + c.volume, 0),
    });
  }
  return out;
}

export interface Pivot {
  index: number;
  price: number;
  kind: 'high' | 'low';
}

export function pivots(candles: Candle[], left = 3, right = 3): Pivot[] {
  const out: Pivot[] = [];
  for (let i = left; i < candles.length - right; i += 1) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j += 1) {
      if (j === i) continue;
      if (candles[j].high >= candles[i].high) isHigh = false;
      if (candles[j].low <= candles[i].low) isLow = false;
    }
    if (isHigh) out.push({ index: i, price: candles[i].high, kind: 'high' });
    else if (isLow) out.push({ index: i, price: candles[i].low, kind: 'low' });
  }
  return out;
}

export function crossedAbove(a: MaybeNum[], b: MaybeNum[], i: number): boolean {
  if (i < 1) return false;
  const a1 = a[i];
  const b1 = b[i];
  const a0 = a[i - 1];
  const b0 = b[i - 1];
  if (a1 === null || b1 === null || a0 === null || b0 === null) return false;
  return a1 > b1 && a0 <= b0;
}

export function crossedBelow(a: MaybeNum[], b: MaybeNum[], i: number): boolean {
  if (i < 1) return false;
  const a1 = a[i];
  const b1 = b[i];
  const a0 = a[i - 1];
  const b0 = b[i - 1];
  if (a1 === null || b1 === null || a0 === null || b0 === null) return false;
  return a1 < b1 && a0 >= b0;
}

// ---------------------------------------------------------------------------
// Volume / flow indicators
// ---------------------------------------------------------------------------

/** On-Balance Volume: cumulative signed volume. */
export function obv(candles: Candle[]): number[] {
  const out: number[] = new Array(candles.length).fill(0);
  for (let i = 1; i < candles.length; i += 1) {
    const prev = out[i - 1];
    const c = candles[i];
    const pc = candles[i - 1].close;
    out[i] = prev + (c.close > pc ? c.volume : c.close < pc ? -c.volume : 0);
  }
  return out;
}

/** Accumulation/Distribution line: cumulative money-flow volume. */
export function adLine(candles: Candle[]): number[] {
  const out: number[] = new Array(candles.length).fill(0);
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const range = c.high - c.low;
    const mfv = range === 0 ? 0 : (((c.close - c.low) - (c.high - c.close)) / range) * c.volume;
    out[i] = (i === 0 ? 0 : out[i - 1]) + mfv;
  }
  return out;
}

/** Chaikin Money Flow over a rolling period (range −1..+1). */
export function cmf(candles: Candle[], period = 20): MaybeNum[] {
  const n = candles.length;
  const out: MaybeNum[] = new Array(n).fill(EMPTY);
  if (n < period) return out;
  const mfv: number[] = candles.map((c) => {
    const range = c.high - c.low;
    return range === 0 ? 0 : (((c.close - c.low) - (c.high - c.close)) / range) * c.volume;
  });
  for (let i = period - 1; i < n; i += 1) {
    let sumMfv = 0;
    let sumVol = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      sumMfv += mfv[j];
      sumVol += candles[j].volume;
    }
    out[i] = sumVol === 0 ? 0 : sumMfv / sumVol;
  }
  return out;
}

/** Money Flow Index (0..100). */
export function mfi(candles: Candle[], period = 14): MaybeNum[] {
  const n = candles.length;
  const out: MaybeNum[] = new Array(n).fill(EMPTY);
  if (n <= period) return out;
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  for (let i = period; i < n; i += 1) {
    let pos = 0;
    let neg = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const flow = tp[j] * candles[j].volume;
      if (tp[j] > tp[j - 1]) pos += flow;
      else if (tp[j] < tp[j - 1]) neg += flow;
    }
    const rs = neg === 0 ? 100 : pos / neg;
    out[i] = 100 - 100 / (1 + rs);
  }
  return out;
}

export interface ChannelResult {
  upper: MaybeNum[];
  middle: MaybeNum[];
  lower: MaybeNum[];
}

/** Donchian channel using the prior `period` bars (excludes the current bar). */
export function donchian(candles: Candle[], period = 20): ChannelResult {
  const n = candles.length;
  const upper: MaybeNum[] = new Array(n).fill(EMPTY);
  const lower: MaybeNum[] = new Array(n).fill(EMPTY);
  const middle: MaybeNum[] = new Array(n).fill(EMPTY);
  for (let i = period; i < n; i += 1) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period; j < i; j += 1) {
      hi = Math.max(hi, candles[j].high);
      lo = Math.min(lo, candles[j].low);
    }
    upper[i] = hi;
    lower[i] = lo;
    middle[i] = (hi + lo) / 2;
  }
  return { upper, middle, lower };
}

/** Keltner channel: EMA of close ± multiplier × ATR. */
export function keltner(candles: Candle[], period = 20, mult = 1.5): ChannelResult {
  const c = closes(candles);
  const middle = ema(c, period);
  const a = atr(candles, period);
  const n = candles.length;
  const upper: MaybeNum[] = new Array(n).fill(EMPTY);
  const lower: MaybeNum[] = new Array(n).fill(EMPTY);
  for (let i = 0; i < n; i += 1) {
    const m = middle[i];
    const av = a[i];
    if (m !== null && av !== null) {
      upper[i] = m + mult * av;
      lower[i] = m - mult * av;
    }
  }
  return { upper, middle, lower };
}

/** Percentile rank of the latest value inside a window (0..100). */
export function percentileRankInWindow(values: MaybeNum[], index: number, window = 100): MaybeNum {
  const current = values[index];
  if (current === null) return null;
  let count = 0;
  let below = 0;
  for (let j = Math.max(0, index - window); j <= index; j += 1) {
    const v = values[j];
    if (v === null) continue;
    count += 1;
    if (v <= current) below += 1;
  }
  return count === 0 ? null : (below / count) * 100;
}
