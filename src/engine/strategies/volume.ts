// VOLUME strategy group — 7 independent engines.
// Each strategy performs its own volume/flow calculation and rule evaluation.

import type { Candle, MaybeNum, PreparedStrategy, StrategyDefinition, StrategySetup } from '../types';
import { adLine, atr, cmf, ema, mfi, obv, rollingVwap, sma } from '../indicators';
import { atrAt, buildSetup, clamp, fmtNum, longSetup, noSetup, shortSetup } from './helpers';

function volumeSma(candles: Candle[], period = 20): MaybeNum[] {
  return sma(candles.map((c) => c.volume), period);
}

// ===========================================================================
// 24. Volume Spike Breakout
// ===========================================================================
const volumeSpike: StrategyDefinition = {
  id: 'volume-spike-breakout',
  number: 24,
  name: 'Volume Spike Breakout',
  shortName: 'Volume Spike',
  category: 'Volume',
  description:
    'Flags unusually high volume (2.2× the 20-bar average) combined with a wide-range candle closing in its extreme third, signaling institutional participation.',
  methodology:
    'Volume is compared to its 20-bar SMA. A spike (≥2.2×) on a bullish candle that closes in the top third of its range and above the prior 5-bar high is BUY. The bearish mirror is SELL. Spikes without directional close location are reported as WAIT (absorption), and very low volume returns CONSOLIDATION.',
    bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
    riskProfile: 'Aggressive',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const vAvg = volumeSma(candles, 20);

      return {
        warmup: Math.min(25, Math.max(0, n - 1)),
        series: { atr: a, volumeAvg: vAvg },
        evaluate(i: number): StrategySetup {
          if (i < 22) return noSetup('Volume average needs at least 22 bars.');
          const c = candles[i];
          const av = atrAt(a, i);
          const avg = vAvg[i];
          if (avg === null || avg <= 0) return noSetup('20-bar volume average not yet available.');
          const ratio = c.volume / avg;
          const rangePos = c.high - c.low > 0 ? (c.close - c.low) / (c.high - c.low) : 0.5;
          const metrics = [
            { label: 'Volume', value: String(Math.round(c.volume)) },
            { label: '20-bar avg volume', value: String(Math.round(avg)) },
            { label: 'Volume ratio', value: `${ratio.toFixed(2)}×` },
            { label: 'Close location', value: `${Math.round(rangePos * 100)}%` },
          ];

          if (ratio < 0.55) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.4,
              takeProfit: c.close + av * 2.8,
              confidence: 34,
              condition: 'Volume dry-up',
              reasons: [`Volume is only ${ratio.toFixed(2)}× the 20-bar average.`, 'Low participation typically precedes further range action.'],
              metrics,
              trigger: 'A volume spike above 2.2× average with directional close',
            });
          }

          if (ratio >= 2.2) {
            const priorHigh = Math.max(...candles.slice(Math.max(0, i - 5), i).map((x) => x.high));
            const priorLow = Math.min(...candles.slice(Math.max(0, i - 5), i).map((x) => x.low));
            if (c.close > c.open && rangePos >= 0.67 && c.close > priorHigh) {
              return longSetup(c.close, av, 1.3, 2.2, {
                action: 'BUY',
                confidence: clamp(60 + Math.min(28, (ratio - 2.2) * 14) + (rangePos - 0.67) * 30, 0, 94),
                condition: 'Bullish volume spike breakout',
                reasons: [
                  `Volume is ${ratio.toFixed(2)}× its 20-bar average — a participation spike.`,
                  `Candle closed in the top ${Math.round((1 - rangePos) * 100)}% of its range above the prior 5-bar high ${fmtNum(priorHigh, 5)}.`,
                  'Stop 1.3×ATR; target 2.2R.',
                ],
                metrics,
              });
            }
            if (c.close < c.open && rangePos <= 0.33 && c.close < priorLow) {
              return shortSetup(c.close, av, 1.3, 2.2, {
                action: 'SELL',
                confidence: clamp(60 + Math.min(28, (ratio - 2.2) * 14) + (0.33 - rangePos) * 30, 0, 94),
                condition: 'Bearish volume spike breakdown',
                reasons: [
                  `Volume is ${ratio.toFixed(2)}× its 20-bar average — a participation spike.`,
                  `Candle closed in the bottom ${Math.round(rangePos * 100)}% of its range below the prior 5-bar low ${fmtNum(priorLow, 5)}.`,
                  'Stop 1.3×ATR; target 2.2R.',
                ],
                metrics,
              });
            }
            return buildSetup({
              action: 'WAIT',
              direction: c.close > c.open ? 'long' : 'short',
              entry: c.close,
              stopLoss: c.close > c.open ? c.close - av * 1.3 : c.close + av * 1.3,
              takeProfit: c.close > c.open ? c.close + av * 2.6 : c.close - av * 2.6,
              confidence: 48,
              condition: 'High-volume absorption candle',
              reasons: [
                `Volume spiked to ${ratio.toFixed(2)}× average but the candle did not clear the recent range extreme.`,
                'Two-sided participation suggests absorption rather than a breakout.',
              ],
              metrics,
              trigger: 'A follow-through close beyond the spike candle high (long) or low (short)',
            });
          }

          const bias = c.close > c.open ? 'long' : 'short';
          return buildSetup({
            action: 'WAIT',
            direction: bias,
            entry: c.close,
            stopLoss: bias === 'long' ? c.close - av * 1.4 : c.close + av * 1.4,
            takeProfit: bias === 'long' ? c.close + av * 2.8 : c.close - av * 2.8,
            confidence: 40,
            condition: 'Normal volume — no confirmation spike',
            reasons: [`Volume at ${ratio.toFixed(2)}× average provides no exceptional confirmation.`],
            metrics,
            trigger: 'Volume expanding to at least 2.2× average on a directional close',
          });
        },
      };
    },
  };

// ===========================================================================
// 25. OBV Trend Confirmation
// ===========================================================================
const obvTrend: StrategyDefinition = {
  id: 'obv-trend-confirmation',
  number: 25,
  name: 'OBV Trend Confirmation',
  shortName: 'OBV Trend',
  category: 'Volume',
  description:
    'Uses On-Balance Volume against its 20-period EMA to confirm whether volume flow supports the price trend before entering.',
  methodology:
    'OBV accumulates signed volume by close direction. When OBV is above its EMA(20) and rising, while price holds above EMA(50), the flow confirms an uptrend — BUY on a fresh OBV/EMA cross or momentum continuation. The bearish mirror is SELL. Flat OBV around its average is reported as CONSOLIDATION.',
    bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
    riskProfile: 'Balanced',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const flow = obv(candles);
      const flowEma = ema(flow, 20);
      const priceEma = ema(candles.map((c) => c.close), 50);
      const spread: MaybeNum[] = flow.map((v, idx) => (flowEma[idx] === null ? null : v - (flowEma[idx] as number)));
      const spreadSma: MaybeNum[] = sma(flow.map((_, idx) => (spread[idx] === null ? 0 : Math.abs(spread[idx] as number))), 20);

      return {
        warmup: Math.min(55, Math.max(0, n - 1)),
        series: { atr: a, obvEma: flowEma, ema50: priceEma },
        evaluate(i: number): StrategySetup {
          if (i < 52) return noSetup('OBV EMA(20) and price EMA(50) need ~55 closed bars.');
          const c = candles[i];
          const av = atrAt(a, i);
          const f = flow[i];
          const fe = flowEma[i];
          const fePrev = flowEma[i - 1];
          const fPrev = flow[i - 1];
          const p = priceEma[i];
          const sp = spread[i];
          const flatBand = spreadSma[i];
          if (fe === null || fePrev === null || p === null || sp === null || flatBand === null) {
            return noSetup('OBV comparison values not yet available.');
          }
          const above = f > fe && f > fPrev;
          const below = f < fe && f < fPrev;
          const crossedUp = fPrev <= (fePrev as number) && f > fe;
          const crossedDown = fPrev >= (fePrev as number) && f < fe;
          const metrics = [
            { label: 'OBV', value: String(Math.round(f)) },
            { label: 'OBV EMA(20)', value: String(Math.round(fe)) },
            { label: 'EMA(50)', value: fmtNum(p, 5) },
            { label: 'OBV spread vs EMA', value: `${sp >= 0 ? '+' : ''}${Math.round(sp)}` },
          ];

          if (flatBand > 0 && Math.abs(sp) < flatBand * 0.12 && !crossedUp && !crossedDown) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.3,
              takeProfit: c.close + av * 2.6,
              confidence: 35,
              condition: 'Flat volume flow',
              reasons: ['OBV is hugging its EMA — buyers and sellers are balanced.'],
              metrics,
              trigger: 'OBV diverging clearly above or below its EMA with price confirmation',
            });
          }

          if (above && c.close > p) {
            const fresh = crossedUp;
            return longSetup(c.close, av, 1.4, 2.2, {
              action: 'BUY',
              confidence: fresh ? 78 : 62,
              condition: fresh ? 'OBV crossed above its EMA in an uptrend' : 'OBV flow confirms the uptrend',
              reasons: [
                `OBV at ${Math.round(f)} is ${sp >= 0 ? 'above' : 'below'} its EMA by ${Math.abs(Math.round(sp))} and rising.`,
                `Price ${fmtNum(c.close, 5)} is above EMA(50) at ${fmtNum(p, 5)}.`,
                fresh ? 'Fresh OBV bull cross adds timing confirmation.' : 'Volume flow continues to support the trend.',
              ],
              metrics,
            });
          }

          if (below && c.close < p) {
            const fresh = crossedDown;
            return shortSetup(c.close, av, 1.4, 2.2, {
              action: 'SELL',
              confidence: fresh ? 78 : 62,
              condition: fresh ? 'OBV crossed below its EMA in a downtrend' : 'OBV flow confirms the downtrend',
              reasons: [
                `OBV at ${Math.round(f)} is below its EMA and falling.`,
                `Price ${fmtNum(c.close, 5)} is below EMA(50) at ${fmtNum(p, 5)}.`,
                fresh ? 'Fresh OBV bear cross adds timing confirmation.' : 'Volume flow continues to support the downtrend.',
              ],
              metrics,
            });
          }

          const conflict = (c.close > p) !== (f > fe);
          return buildSetup({
            action: 'WAIT',
            direction: c.close > p ? 'long' : 'short',
            entry: c.close,
            stopLoss: c.close > p ? c.close - av * 1.4 : c.close + av * 1.4,
            takeProfit: c.close > p ? c.close + av * 2.8 : c.close - av * 2.8,
            confidence: conflict ? 34 : 45,
            condition: conflict ? 'Price and volume flow disagree' : 'Flow not aligned yet',
            reasons: conflict
              ? ['Price trend and OBV direction conflict — volume is not confirming the move.']
              : ['OBV and price EMA are not aligned in the same direction.'],
            metrics,
            trigger: 'OBV and price both above/below their EMAs with OBV rising/falling',
          });
        },
      };
    },
  };

// ===========================================================================
// 26. Chaikin Money Flow
// ===========================================================================
const chaikinMoneyFlow: StrategyDefinition = {
  id: 'chaikin-money-flow',
  number: 26,
  name: 'Chaikin Money Flow',
  shortName: 'CMF Flow',
  category: 'Volume',
  description:
    'Measures buying and selling pressure over 20 periods using close location within each bar range weighted by volume.',
  methodology:
    'CMF(20) above +0.10 with price above EMA(20) is BUY; below −0.10 with price below EMA(20) is SELL. CMF between −0.05 and +0.05 marks CONSOLIDATION. CMF and price disagreement returns WAIT.',
    bestTimeframes: ['M15', 'H1', 'H4', 'D1'],
    riskProfile: 'Balanced',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const flow = cmf(candles, 20);
      const priceEma = ema(candles.map((c) => c.close), 20);

      return {
        warmup: Math.min(25, Math.max(0, n - 1)),
        series: { atr: a, ema20: priceEma },
        evaluate(i: number): StrategySetup {
          if (i < 22) return noSetup('CMF(20) needs at least 22 bars.');
          const c = candles[i];
          const av = atrAt(a, i);
          const v = flow[i];
          const vPrev = flow[i - 1];
          const e = priceEma[i];
          if (v === null || e === null) return noSetup('CMF or EMA(20) not yet available.');
          const rising = vPrev === null ? v >= 0 : v > vPrev;
          const falling = vPrev === null ? v <= 0 : v < vPrev;
          const metrics = [
            { label: 'CMF(20)', value: v.toFixed(3) },
            { label: 'Condition', value: v > 0.10 ? 'Strong buying' : v < -0.1 ? 'Strong selling' : v > 0.05 ? 'Mild buying' : v < -0.05 ? 'Mild selling' : 'Balanced' },
            { label: 'EMA(20)', value: fmtNum(e, 5) },
          ];

          if (v >= 0.10 && rising && c.close > e) {
            return longSetup(c.close, av, 1.5, 2.2, {
              action: 'BUY',
              confidence: clamp(58 + Math.min(30, (v - 0.1) * 180) + (c.close > c.open ? 6 : 0), 0, 93),
              condition: 'Money flow accumulation',
              reasons: [
                `CMF(20) is ${v.toFixed(3)} (strong buying pressure) and rising.`,
                `Price is above EMA(20) at ${fmtNum(e, 5)}.`,
              ],
              metrics,
            });
          }
          if (v <= -0.10 && falling && c.close < e) {
            return shortSetup(c.close, av, 1.5, 2.2, {
              action: 'SELL',
              confidence: clamp(58 + Math.min(30, (-v - 0.1) * 180) + (c.close < c.open ? 6 : 0), 0, 93),
              condition: 'Money flow distribution',
              reasons: [
                `CMF(20) is ${v.toFixed(3)} (strong selling pressure) and falling.`,
                `Price is below EMA(20) at ${fmtNum(e, 5)}.`,
              ],
              metrics,
            });
          }
          if (Math.abs(v) < 0.05) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.4,
              takeProfit: c.close + av * 2.8,
              confidence: 33,
              condition: 'Balanced money flow',
              reasons: [`CMF(20) at ${v.toFixed(3)} shows no net pressure — buyers and sellers are balanced.`],
              metrics,
              trigger: 'CMF expanding beyond ±0.10 with price on the same side of EMA(20)',
            });
          }
          return buildSetup({
            action: 'WAIT',
            direction: v > 0 ? 'long' : 'short',
            entry: c.close,
            stopLoss: v > 0 ? c.close - av * 1.5 : c.close + av * 1.5,
            takeProfit: v > 0 ? c.close + av * 3 : c.close - av * 3,
            confidence: 42,
            condition: 'Mild, unconfirmed money flow',
            reasons: [`CMF(20) at ${v.toFixed(3)} is directional but lacks momentum or price alignment.`],
            metrics,
            trigger: 'CMF above +0.10 and rising with price above EMA(20), or the mirror for SELL',
          });
        },
      };
    },
  };

// ===========================================================================
// 27. Money Flow Index Reversal
// ===========================================================================
const mfiReversal: StrategyDefinition = {
  id: 'mfi-reversal',
  number: 27,
  name: 'Money Flow Index Reversal',
  shortName: 'MFI Reversal',
  category: 'Volume',
  description:
    'A volume-weighted RSI using typical price × volume. Reads oversold (<20) for reversals higher and overbought (>80) for reversals lower.',
    methodology:
    'MFI(14) below 20 that turns upward is BUY (oversold reversal); above 80 that turns downward is SELL (overbought reversal). MFI between 45 and 55 is CONSOLIDATION. Mid-range readings outside those bands return WAIT. An MFI cross through the 50 line with momentum may extend the trade signal.',
    bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
    riskProfile: 'Conservative',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const flow = mfi(candles, 14);
      const priceEma = ema(candles.map((c) => c.close), 20);

      return {
        warmup: Math.min(18, Math.max(0, n - 1)),
        series: { atr: a, mfi: flow, ema20: priceEma },
        evaluate(i: number): StrategySetup {
          if (i < 16) return noSetup('MFI(14) needs at least 16 bars.');
          const c = candles[i];
          const av = atrAt(a, i);
          const v = flow[i];
          const vPrev = flow[i - 1];
          if (v === null) return noSetup('MFI not yet available for this bar.');
          const prev = vPrev ?? v;
          const turningUp = v > prev;
          const metrics = [
            { label: 'MFI(14)', value: v.toFixed(1) },
            { label: 'Previous MFI', value: prev.toFixed(1) },
            { label: 'Zone', value: v < 20 ? 'Oversold' : v > 80 ? 'Overbought' : 'Mid-range' },
          ];

          if (prev < 20 || (v < 28 && turningUp && v > prev)) {
            return longSetup(c.close, av, 1.5, 2.2, {
              action: 'BUY',
              confidence: clamp(64 + Math.min(24, (28 - v) * 2), 0, 90),
              condition: 'Money flow oversold reversal',
              reasons: [
                `MFI(14) at ${v.toFixed(1)} is emerging from oversold territory and turning up.`,
                'Volume-weighted exhaustion of sellers supports a rebound attempt.',
              ],
              metrics,
            });
          }
          if (prev > 80 || (v > 72 && !turningUp && v < prev)) {
            return shortSetup(c.close, av, 1.5, 2.2, {
              action: 'SELL',
              confidence: clamp(64 + Math.min(24, (v - 72) * 2), 0, 90),
              condition: 'Money flow overbought reversal',
              reasons: [
                `MFI(14) at ${v.toFixed(1)} is retreating from overbought territory.`,
                'Volume-weighted exhaustion of buyers supports a pullback attempt.',
              ],
              metrics,
            });
          }
          if (v >= 45 && v <= 55) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.4,
              takeProfit: c.close + av * 2.8,
              confidence: 32,
              condition: 'Balanced money flow (mid-range MFI)',
              reasons: [`MFI(14) at ${v.toFixed(1)} sits in the neutral 45–55 band.`],
              metrics,
              trigger: 'MFI reaching 20 (oversold) or 80 (overbought) with a turn',
            });
          }
          return buildSetup({
            action: 'WAIT',
            direction: v > 50 ? 'long' : 'short',
            entry: c.close,
            stopLoss: v > 50 ? c.close - av * 1.4 : c.close + av * 1.4,
            takeProfit: v > 50 ? c.close + av * 2.8 : c.close - av * 2.8,
            confidence: 44,
            condition: 'MFI mid-range — no extreme',
            reasons: [`MFI(14) at ${v.toFixed(1)} is between the 20 and 80 extremes.`],
            metrics,
            trigger: `MFI ${turningUp ? 'rising toward 80 for a SELL watch' : 'falling toward 20 for a BUY watch'}`,
          });
        },
      };
    },
  };

// ===========================================================================
// 28. Accumulation / Distribution Line
// ===========================================================================
const adLineTrend: StrategyDefinition = {
  id: 'accumulation-distribution',
  number: 28,
  name: 'Accumulation / Distribution Line',
  shortName: 'A/D Line',
  category: 'Volume',
  description:
    'Tracks cumulative accumulation versus distribution using close location within the bar range, signaling whether smart money is absorbing supply or unloading inventory.',
    methodology:
    'The A/D line is compared with its EMA(20). When the line crosses above its EMA and price finishes above EMA(20), the market is being accumulated — BUY. A cross below while price is under EMA(20) is SELL. When A/D and price disagree (price up, line down or vice versa) the engine reports WAIT for a possible distribution/absorption phase. A flat A/D inside its recent range becomes CONSOLIDATION.',
    bestTimeframes: ['M15', 'H1', 'H4', 'D1'],
    riskProfile: 'Balanced',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const ad = adLine(candles);
      const adEma = ema(ad, 20);
      const priceEma = ema(candles.map((c) => c.close), 20);
      const delta: MaybeNum[] = ad.map((v, idx) => (adEma[idx] === null ? null : v - (adEma[idx] as number)));
      const absAdDeltaAvg: MaybeNum[] = sma(delta.map((d) => (d === null ? 0 : Math.abs(d))), 20);

      return {
        warmup: Math.min(25, Math.max(0, n - 1)),
        series: { atr: a, adEma: adEma, ema20: priceEma },
        evaluate(i: number): StrategySetup {
          if (i < 22) return noSetup('A/D line EMA(20) needs at least 22 bars.');
          const c = candles[i];
          const av = atrAt(a, i);
          const line = ad[i];
          const linePrev = ad[i - 1];
          const e = adEma[i];
          const ePrev = adEma[i - 1];
          const pe = priceEma[i];
          const d = delta[i];
          const flat = absAdDeltaAvg[i];
          if (e === null || ePrev === null || pe === null || d === null) {
            return noSetup('A/D comparison series not yet available.');
          }
          const crossedUp = linePrev <= (ePrev as number) && line > e;
          const crossedDown = linePrev >= (ePrev as number) && line < e;
          const metrics = [
            { label: 'A/D line', value: String(Math.round(line)) },
            { label: 'A/D EMA(20)', value: String(Math.round(e)) },
            { label: 'A/D vs EMA', value: `${d >= 0 ? '+' : ''}${Math.round(d)}` },
            { label: 'Price EMA(20)', value: fmtNum(pe, 5) },
          ];

          if (flat !== null && Math.abs(d) < flat * 0.10 && !crossedUp && !crossedDown) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.3,
              takeProfit: c.close + av * 2.6,
              confidence: 35,
              condition: 'A/D line flat around its average',
              reasons: ['Accumulation and distribution are cancelling out; the line is flat around its EMA.'],
              metrics,
              trigger: 'A/D line separating clearly from its EMA',
            });
          }

          if (crossedUp && c.close > pe) {
            return longSetup(c.close, av, 1.4, 2.2, {
              action: 'BUY',
              confidence: 76,
              condition: 'Fresh accumulation cross',
              reasons: [
                `A/D line crossed above its EMA(20) while price holds above EMA(20) at ${fmtNum(pe, 5)}.`,
                'Volume-weighted close location shows buyers absorbing supply.',
              ],
              metrics,
            });
          }
          if (crossedDown && c.close < pe) {
            return shortSetup(c.close, av, 1.4, 2.2, {
              action: 'SELL',
              confidence: 76,
              condition: 'Fresh distribution cross',
              reasons: [
                `A/D line crossed below its EMA(20) while price sits below EMA(20) at ${fmtNum(pe, 5)}.`,
                'Volume-weighted close location shows supply being distributed.',
              ],
              metrics,
            });
          }

          const priceUp = c.close > pe;
          const adUp = line > e;
          if (priceUp !== adUp) {
            return buildSetup({
              action: 'WAIT',
              direction: adUp ? 'long' : 'short',
              entry: c.close,
              stopLoss: adUp ? c.close - av * 1.4 : c.close + av * 1.4,
              takeProfit: adUp ? c.close + av * 2.8 : c.close - av * 2.8,
              confidence: 36,
              condition: 'Price and A/D line diverging',
              reasons: ['The A/D line is not confirming the price trend — a possible absorption or distribution phase.'],
              metrics,
              trigger: 'A/D line crossing its EMA in the direction of the price trend',
            });
          }
          return buildSetup({
            action: 'WAIT',
            direction: adUp ? 'long' : 'short',
            entry: c.close,
            stopLoss: adUp ? c.close - av * 1.4 : c.close + av * 1.4,
            takeProfit: adUp ? c.close + av * 2.8 : c.close - av * 2.8,
            confidence: 48,
            condition: 'A/D confirms trend — awaiting a fresh cross',
            reasons: ['A/D line and price are aligned but there is no fresh cross trigger.'],
            metrics,
            trigger: 'A new A/D cross above/below its EMA(20) aligned with price',
          });
        },
      };
    },
  };

// ===========================================================================
// 29. VWAP Reversion
// ===========================================================================
const vwapReversion: StrategyDefinition = {
  id: 'vwap-reversion',
  number: 29,
  name: 'VWAP Reversion',
  shortName: 'VWAP Reversion',
  category: 'Volume',
  description:
    'Uses a rolling 20-bar volume-weighted average price. Extreme deviations from VWAP with a rejecting candle suggest reversion toward the fair price.',
  methodology:
    'VWAP is computed over the last 20 bars using typical price × volume. A close at least 1.5×ATR below VWAP with a bullish rejection candle (close > open) is BUY targeting VWAP. A close 1.5×ATR above VWAP with a bearish candle is SELL targeting VWAP. When price sits within 0.25×ATR of VWAP, the market is CONSOLIDATION around fair value.',
    bestTimeframes: ['M1', 'M5', 'M15', 'H1'],
    riskProfile: 'Aggressive',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const vwap = rollingVwap(candles, 20);

      return {
        warmup: Math.min(22, Math.max(0, n - 1)),
        series: { atr: a, vwap: vwap },
        evaluate(i: number): StrategySetup {
          if (i < 21) return noSetup('Rolling VWAP(20) needs at least 22 bars.');
          const c = candles[i];
          const av = atrAt(a, i);
          const v = vwap[i];
          if (v === null) return noSetup('VWAP not yet available.');
          const dist = c.close - v;
          const distAtr = av > 0 ? dist / av : 0;
          const metrics = [
            { label: 'VWAP(20)', value: fmtNum(v, 5) },
            { label: 'Close − VWAP', value: `${dist >= 0 ? '+' : ''}${fmtNum(dist, 5)}` },
            { label: 'Distance', value: `${distAtr.toFixed(2)}×ATR` },
            { label: 'ATR(14)', value: fmtNum(av, 5) },
          ];

          if (distAtr <= -1.5 && c.close > c.open) {
            const entry = c.close;
            const sl = c.low - av * 0.25;
            const risk = Math.max(entry - sl, av * 0.5);
            return buildSetup({
              action: 'BUY',
              direction: 'long',
              entry,
              stopLoss: sl,
              takeProfit: v,
              confidence: clamp(58 + Math.min(24, (Math.abs(distAtr) - 1.5) * 20) + (c.close > c.open ? 6 : 0), 0, 90),
              condition: 'Bearish VWAP stretch rejected',
              reasons: [
                `Close is ${Math.abs(distAtr).toFixed(2)}×ATR below VWAP at ${fmtNum(v, 5)}.`,
                'The bullish rejection candle suggests the stretch is exhausting.',
                'Target is the VWAP fair value.',
              ],
              metrics,
            });
          }
          if (distAtr >= 1.5 && c.close < c.open) {
            const entry = c.close;
            const sl = c.high + av * 0.25;
            const risk = Math.max(sl - entry, av * 0.5);
            return buildSetup({
              action: 'SELL',
              direction: 'short',
              entry,
              stopLoss: sl,
              takeProfit: v,
              confidence: clamp(58 + Math.min(24, (distAtr - 1.5) * 20) + (c.close < c.open ? 6 : 0), 0, 90),
              condition: 'Bullish VWAP stretch rejected',
              reasons: [
                `Close is ${distAtr.toFixed(2)}×ATR above VWAP at ${fmtNum(v, 5)}.`,
                'The bearish rejection candle suggests overextension.',
                'Target is the VWAP fair value.',
              ],
              metrics,
            });
          }
          if (Math.abs(distAtr) <= 0.25) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.2,
              takeProfit: c.close + av * 2.4,
              confidence: 33,
              condition: 'Price at VWAP fair value',
              reasons: [`Close sits within ${Math.abs(distAtr).toFixed(2)}×ATR of VWAP — fair value balance.`],
              metrics,
              trigger: 'A stretch of ±1.5×ATR from VWAP with a rejection candle',
            });
          }
          if (distAtr < 0) {
            return buildSetup({
              action: 'WAIT',
              direction: 'long',
              entry: c.close,
              stopLoss: c.close - av * 1.2,
              takeProfit: v,
              confidence: 42,
              condition: 'Below VWAP — no rejection yet',
              reasons: ['Price is below VWAP but the deviation is not extreme or lacks a rejection candle.'],
              metrics,
              trigger: 'A close ≥1.5×ATR below VWAP that closes above its open',
            });
          }
          return buildSetup({
            action: 'WAIT',
            direction: 'short',
            entry: c.close,
            stopLoss: c.close + av * 1.2,
            takeProfit: v,
            confidence: 42,
            condition: 'Above VWAP — no rejection yet',
            reasons: ['Price is above VWAP but the deviation is not extreme or lacks a rejection candle.'],
            metrics,
            trigger: 'A close ≥1.5×ATR above VWAP that closes below its open',
          });
        },
      };
    },
  };

// ===========================================================================
// 30. Volume-Weighted Momentum
// ===========================================================================
const volumeWeightedMomentum: StrategyDefinition = {
  id: 'volume-weighted-momentum',
  number: 30,
  name: 'Volume-Weighted Momentum',
  shortName: 'Volume Momentum',
  category: 'Volume',
  description:
    'Scores the last 10 bars of price change weighted by relative volume, detecting moves backed by genuine participation rather than thin-market drift.',
  methodology:
    'Each bar contributes (close − prior close) × (volume ÷ 20-bar average volume). The sum over 10 bars is scaled by ATR into a momentum score. A score above +0.8 with the last close above EMA(20) is BUY; below −0.8 with close below EMA(20) is SELL. Scores between −0.25 and +0.25 mark CONSOLIDATION. Flat volume-weighted momentum returns WAIT.',
    bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
    riskProfile: 'Balanced',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const vAvg = volumeSma(candles, 20);
      const priceEma = ema(candles.map((c) => c.close), 20);
      const score: MaybeNum[] = new Array(n).fill(null);

      for (let i = 30; i < n; i += 1) {
        let total = 0;
        for (let j = i - 9; j <= i; j += 1) {
          const avg = vAvg[j];
          if (avg === null || avg <= 0) continue;
          const relVol = candles[j].volume / avg;
          total += (candles[j].close - candles[j - 1].close) * relVol;
        }
        const av = atrAt(a, i);
        score[i] = av > 0 ? total / av : 0;
      }

      return {
        warmup: Math.min(32, Math.max(0, n - 1)),
        series: { atr: a, ema20: priceEma },
        evaluate(i: number): StrategySetup {
          if (i < 30) return noSetup('Volume-weighted momentum needs 30 bars.');
          const c = candles[i];
          const av = atrAt(a, i);
          const sc = score[i];
          const scPrev = score[i - 1];
          const e = priceEma[i];
          if (sc === null || e === null) return noSetup('Momentum score not yet available.');
          const rising = scPrev === null ? true : sc > scPrev;
          const metrics = [
            { label: 'VW momentum score', value: `${sc >= 0 ? '+' : ''}${sc.toFixed(2)} ATR` },
            { label: 'Previous score', value: scPrev === null ? '—' : `${scPrev >= 0 ? '+' : ''}${scPrev.toFixed(2)}` },
            { label: 'EMA(20)', value: fmtNum(e, 5) },
          ];

          if (sc >= 0.8 && rising && c.close > e) {
            return longSetup(c.close, av, 1.4, 2.2, {
              action: 'BUY',
              confidence: clamp(58 + Math.min(30, (sc - 0.8) * 22), 0, 92),
              condition: 'Volume-backed bullish momentum',
              reasons: [
                `Volume-weighted momentum is ${sc.toFixed(2)} ATR and rising.`,
                `Close ${fmtNum(c.close, 5)} holds above EMA(20) at ${fmtNum(e, 5)}.`,
              ],
              metrics,
            });
          }
          if (sc <= -0.8 && !rising && c.close < e) {
            return shortSetup(c.close, av, 1.4, 2.2, {
              action: 'SELL',
              confidence: clamp(58 + Math.min(30, (-sc - 0.8) * 22), 0, 92),
              condition: 'Volume-backed bearish momentum',
              reasons: [
                `Volume-weighted momentum is ${sc.toFixed(2)} ATR and falling.`,
                `Close ${fmtNum(c.close, 5)} is below EMA(20) at ${fmtNum(e, 5)}.`,
              ],
              metrics,
            });
          }
          if (Math.abs(sc) <= 0.25) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.3,
              takeProfit: c.close + av * 2.6,
              confidence: 34,
              condition: 'Neutral volume-weighted momentum',
              reasons: ['Weighted price change over the last 10 bars is near zero — no participation-driven move.'],
              metrics,
              trigger: 'Score expanding beyond ±0.8 ATR with price aligned to EMA(20)',
            });
          }
          const conflict = (sc > 0) !== (c.close > e);
          return buildSetup({
            action: 'WAIT',
            direction: sc > 0 ? 'long' : 'short',
            entry: c.close,
            stopLoss: sc > 0 ? c.close - av * 1.4 : c.close + av * 1.4,
            takeProfit: sc > 0 ? c.close + av * 2.8 : c.close - av * 2.8,
            confidence: conflict ? 34 : 44,
            condition: conflict ? 'Momentum and price EMA disagree' : 'Momentum below entry threshold',
            reasons: [conflict ? 'Momentum sign conflicts with the EMA(20) side — the move is not volume-confirmed.' : 'Score is directional but below the ±0.8 ATR entry threshold.'],
            metrics,
            trigger: 'Score beyond ±0.8 ATR, rising/falling, with price on the same side of EMA(20)',
          });
        },
      };
    },
  };

export const VOLUME_STRATEGIES: StrategyDefinition[] = [
  volumeSpike,
  obvTrend,
  chaikinMoneyFlow,
  mfiReversal,
  adLineTrend,
  vwapReversion,
  volumeWeightedMomentum,
];
