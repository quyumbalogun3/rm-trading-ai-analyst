// Multi-timeframe top-down analysis engine.
// Each timeframe is analysed independently using a trend/bias engine:
//   HTF bias: EMA(50) vs EMA(200) + slope of EMA(50)
//   Strength: ADX(14) with +DI/-DI
//   Momentum: RSI(14) relative to 50
// Result: BUY / SELL / WAIT / CONSOLIDATION per timeframe with entry, stop,
// target and a clearly-labelled market condition. All inputs are demo candles.

import type { Action, Candle, Direction, MaybeNum, TimeframeId } from './types';
import { adx, atr, ema, rsi } from './indicators';
import { atrAt, clamp, conditionFromAdx, fmtNum, roundPrice } from './strategies/helpers';

export interface TimeframeAnalysis {
  timeframe: TimeframeId;
  signal: Action;
  direction: Direction;
  entry: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  riskReward: number | null;
  confidence: number;
  condition: string;
  trend: 'Uptrend' | 'Downtrend' | 'Range';
  momentum: string;
  volatilityPct: number;
  adx: number | null;
  rsi: number | null;
  reasons: string[];
}

const TF_WEIGHTS: Record<TimeframeId, number> = {
  W1: 5,
  D1: 4,
  H4: 3,
  H1: 2.5,
  M30: 2,
  M15: 1.5,
  M5: 1,
  M1: 0.5,
};

export function timeframeWeight(tf: TimeframeId): number {
  return TF_WEIGHTS[tf];
}

/** Analyse one timeframe's candles with the top-down bias engine. */
export function analyzeTimeframe(timeframe: TimeframeId, candles: Candle[]): TimeframeAnalysis {
  const n = candles.length;
  if (n < 20) {
    return {
      timeframe,
      signal: 'NO SETUP',
      direction: 'neutral',
      entry: null,
      stopLoss: null,
      takeProfit: null,
      riskReward: null,
      confidence: 0,
      condition: 'Insufficient data',
      trend: 'Range',
      momentum: 'n/a',
      volatilityPct: 0,
      adx: null,
      rsi: null,
      reasons: ['Not enough candles were returned for this timeframe.'],
    };
  }

  const closesArr = candles.map((c) => c.close);
  const fast = ema(closesArr, Math.min(50, Math.max(8, Math.floor(n / 5))));
  const slowPeriod = Math.min(200, Math.max(21, Math.floor(n / 2.4)));
  const slow = ema(closesArr, slowPeriod);
  const atrSeries = atr(candles, 14);
  const adxRes = adx(candles, 14);
  const rsiSeries = rsi(closesArr, 14);

  const i = n - 1;
  const c = candles[i];
  const atrValue = atrAt(atrSeries, i);
  const fastNow = fast[i];
  const fastPrev = fast[Math.max(0, i - 3)];
  const slowNow = slow[i];
  const adxNow = adxRes.adx[i];
  const plusNow = adxRes.plusDI[i];
  const minusNow = adxRes.minusDI[i];
  const rsiNow = rsiSeries[i];

  const volPct = c.close > 0 ? (atrValue / c.close) * 100 : 0;

  if (fastNow === null || slowNow === null || adxNow === null || rsiNow === null) {
    return {
      timeframe,
      signal: 'NO SETUP',
      direction: 'neutral',
      entry: null,
      stopLoss: null,
      takeProfit: null,
      riskReward: null,
      confidence: 0,
      condition: 'Indicator warm-up incomplete',
      trend: 'Range',
      momentum: 'n/a',
      volatilityPct: Number(volPct.toFixed(3)),
      adx: null,
      rsi: null,
      reasons: ['Moving averages, ADX or RSI are still warming up on this timeframe.'],
    };
  }

  const fastSlope = fastPrev === null ? 0 : fastNow - fastPrev;
  const spreadPct = ((fastNow - slowNow) / slowNow) * 100;
  const aligned = spreadPct > 0.02 && fastSlope > 0 ? 'Uptrend' : spreadPct < -0.02 && fastSlope < 0 ? 'Downtrend' : 'Range';
  const trendStrength = adxNow >= 25 ? 'Strong' : adxNow >= 18 ? 'Developing' : 'Weak';
  const condition = conditionFromAdx(adxNow, volPct);
  const momentum = rsiNow >= 60 ? 'Bullish' : rsiNow <= 40 ? 'Bearish' : 'Neutral';
  const diBull = (plusNow ?? 0) > (minusNow ?? 0);

  const base = {
    timeframe,
    volatilityPct: Number(volPct.toFixed(3)),
    adx: Number(adxNow.toFixed(1)),
    rsi: Number(rsiNow.toFixed(1)),
    condition,
  };

  // CONSOLIDATION: weak trend strength and range-bound bias
  if (adxNow < 16 && aligned === 'Range') {
    return {
      ...base,
      signal: 'CONSOLIDATION',
      direction: 'neutral',
      entry: roundPrice(c.close),
      stopLoss: roundPrice(c.close - atrValue * 1.2),
      takeProfit: roundPrice(c.close + atrValue * 2.4),
      riskReward: 2,
      confidence: 34,
      trend: 'Range',
      momentum,
      reasons: [
        `ADX at ${adxNow.toFixed(1)} shows no directional trend.`,
        `EMA structure (${spreadPct >= 0 ? '+' : ''}${spreadPct.toFixed(2)}%) is flat — price is range-bound.`,
      ],
    };
  }

  const bullBias = spreadPct > 0.02 && fastSlope > 0 && diBull && rsiNow >= 48;
  const bearBias = spreadPct < -0.02 && fastSlope < 0 && !diBull && rsiNow <= 52;

  if (bullBias && adxNow >= 18) {
    const entry = c.close;
    const stop = entry - atrValue * (adxNow >= 25 ? 1.8 : 1.5);
    const target = entry + Math.abs(entry - stop) * (adxNow >= 25 ? 2.4 : 1.8);
    const risk = Math.abs(entry - stop);
    return {
      ...base,
      signal: 'BUY',
      direction: 'long',
      entry: roundPrice(entry),
      stopLoss: roundPrice(stop),
      takeProfit: roundPrice(target),
      riskReward: risk > 0 ? Number((Math.abs(target - entry) / risk).toFixed(2)) : null,
      confidence: clamp(
        50 + Math.min(22, (adxNow - 18) * 1.6) + Math.min(14, Math.max(0, rsiNow - 50) * 0.6) + (adxNow >= 25 ? 8 : 0),
        0,
        94
      ),
      trend: 'Uptrend',
      momentum,
      reasons: [
        `EMA fast is ${spreadPct.toFixed(2)}% above slow and rising — uptrend structure.`,
        `ADX ${adxNow.toFixed(1)} (${trendStrength.toLowerCase()}) with +DI above −DI.`,
        `RSI ${rsiNow.toFixed(1)} shows ${momentum.toLowerCase()} momentum.`,
        `Stop ${fmtNum(stop, 5)} (${adxNow >= 25 ? '1.8' : '1.5'}×ATR); target ${adxNow >= 25 ? '2.4R' : '1.8R'}.`,
      ],
    };
  }

  if (bearBias && adxNow >= 18) {
    const entry = c.close;
    const stop = entry + atrValue * (adxNow >= 25 ? 1.8 : 1.5);
    const target = entry - Math.abs(stop - entry) * (adxNow >= 25 ? 2.4 : 1.8);
    const risk = Math.abs(stop - entry);
    return {
      ...base,
      signal: 'SELL',
      direction: 'short',
      entry: roundPrice(entry),
      stopLoss: roundPrice(stop),
      takeProfit: roundPrice(target),
      riskReward: risk > 0 ? Number((Math.abs(entry - target) / risk).toFixed(2)) : null,
      confidence: clamp(
        50 + Math.min(22, (adxNow - 18) * 1.6) + Math.min(14, Math.max(0, 50 - rsiNow) * 0.6) + (adxNow >= 25 ? 8 : 0),
        0,
        94
      ),
      trend: 'Downtrend',
      momentum,
      reasons: [
        `EMA fast is ${spreadPct.toFixed(2)}% below slow and falling — downtrend structure.`,
        `ADX ${adxNow.toFixed(1)} (${trendStrength.toLowerCase()}) with −DI above +DI.`,
        `RSI ${rsiNow.toFixed(1)} shows ${momentum.toLowerCase()} momentum.`,
        `Stop ${fmtNum(stop, 5)} (${adxNow >= 25 ? '1.8' : '1.5'}×ATR); target ${adxNow >= 25 ? '2.4R' : '1.8R'}.`,
      ],
    };
  }

  // WAIT: directional lean without sufficient confirmation
  const bias = bullBias ? 'long' : bearBias ? 'short' : spreadPct > 0 ? 'long' : 'short';
  const entry = c.close;
  const stop = bias === 'long' ? entry - atrValue * 1.5 : entry + atrValue * 1.5;
  const target = bias === 'long' ? entry + atrValue * 3 : entry - atrValue * 3;
  return {
    ...base,
    signal: 'WAIT',
    direction: bias,
    entry: roundPrice(entry),
    stopLoss: roundPrice(stop),
    takeProfit: roundPrice(target),
    riskReward: 2,
    confidence: 44,
    trend: aligned,
    momentum,
    reasons: [
      adxNow < 18
        ? `ADX at ${adxNow.toFixed(1)} is too weak for a ${bias} entry.`
        : `EMA/DI/RSI confirmation is incomplete for a ${bias} entry.`,
      `EMA spread ${spreadPct >= 0 ? '+' : ''}${spreadPct.toFixed(2)}%, RSI ${rsiNow.toFixed(1)}.`,
      'Waiting for trend strength and momentum to align.',
    ],
  };
}

export interface TopDownRow extends TimeframeAnalysis {
  weight: number;
}

export interface TopDownSummary {
  rows: TopDownRow[];
  verdict: Action;
  dominant: Direction;
  alignmentScore: number;
  bullish: number;
  bearish: number;
  neutral: number;
  confluence: string;
  reasons: string[];
}

/** Combine per-timeframe results into a weighted top-down verdict. */
export function buildTopDown(rows: TimeframeAnalysis[]): TopDownSummary {
  const weighted = rows.map((r) => ({ ...r, weight: TF_WEIGHTS[r.timeframe] ?? 1 }));
  let score = 0;
  let totalWeight = 0;
  let bullish = 0;
  let bearish = 0;
  let neutral = 0;
  for (const r of weighted) {
    if (r.signal === 'BUY') {
      score += r.weight * (r.confidence / 100);
      bullish += 1;
    } else if (r.signal === 'SELL') {
      score -= r.weight * (r.confidence / 100);
      bearish += 1;
    } else {
      neutral += 1;
    }
    totalWeight += r.weight;
  }
  const alignmentScore = totalWeight > 0 ? Number(((score / totalWeight) * 100).toFixed(1)) : 0;
  const abs = Math.abs(alignmentScore);
  const dominant: Direction = alignmentScore > 8 ? 'long' : alignmentScore < -8 ? 'short' : 'neutral';

  let verdict: Action;
  if (abs >= 22) verdict = alignmentScore > 0 ? 'BUY' : 'SELL';
  else if (abs < 6 && neutral >= rows.length / 2) verdict = 'CONSOLIDATION';
  else verdict = 'WAIT';

  const reasons: string[] = [
    `Weighted alignment score ${alignmentScore >= 0 ? '+' : ''}${alignmentScore.toFixed(1)} (scale −100…+100).`,
    `${bullish} timeframe${bullish === 1 ? '' : 's'} in BUY, ${bearish} in SELL, ${neutral} neutral.`,
    verdict === 'BUY'
      ? 'Higher-timeframe trend and momentum align bullish.'
      : verdict === 'SELL'
        ? 'Higher-timeframe trend and momentum align bearish.'
        : verdict === 'CONSOLIDATION'
          ? 'Most timeframes are range-bound — no directional edge.'
          : 'Timeframes disagree or lack confirmation — stand aside until alignment improves.',
  ];

  const confluence = abs >= 50 ? 'Strong confluence' : abs >= 30 ? 'Moderate confluence' : abs >= 15 ? 'Mixed' : 'Divergent';

  return { rows: weighted, verdict, dominant, alignmentScore, bullish, bearish, neutral, confluence, reasons };
}

/** Convenience: analyse a map of timeframe → candles into a full top-down result. */
export function runTopDown(candlesByTf: Partial<Record<TimeframeId, Candle[]>>, order: TimeframeId[]): TopDownSummary {
  const rows: TimeframeAnalysis[] = [];
  for (const tf of order) {
    const candles = candlesByTf[tf];
    if (candles && candles.length > 0) rows.push(analyzeTimeframe(tf, candles));
  }
  return buildTopDown(rows);
}
