// OSCILLATOR strategy group — 8 independent engines.
// Each strategy performs its own indicator calculation and rule evaluation.

import type { Candle, MaybeNum, StrategyDefinition } from '../types';
import { adx, atr, bollinger, cci, closes, crossedAbove, crossedBelow, ema, macd, rsi, sma, stochastic, williamsR } from '../indicators';
import { atrAt, buildSetup, clamp, conditionFromAdx, fmtNum, lastNum, longSetup, noSetup, pct, shortSetup } from './helpers';

// 9 ---------------------------------------------------------------------------
const rsiReversal: StrategyDefinition = {
  id: 'rsi-reversal',
  number: 9,
  name: 'RSI Overbought / Oversold Reversal',
  shortName: 'RSI Reversal',
  category: 'Oscillator',
  description: 'Mean-reversion model trading RSI(14) reclaims of the 30 oversold boundary and losses of the 70 overbought boundary.',
  methodology: 'BUY when RSI(14) crosses back above 30 after being oversold; SELL when RSI loses 70 from overbought. Stop 1.5×ATR, target 2R. RSI stuck in the 45–55 band is consolidation.',
  bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const cl = closes(candles);
    const r = rsi(cl, 14);
    const atrS = atr(candles, 14);
    const warmup = 32;

    return {
      warmup,
      series: { 'RSI 14': r },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up RSI(14).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const rv = r[i];
        const rPrev = r[i - 1];
        const e50v = lastNum(ema(cl, 50), i, c.close);
        if (rv === null || rPrev === null) return noSetup('RSI(14) unavailable.');
        const metrics = [
          { label: 'RSI 14', value: rv.toFixed(1) },
          { label: 'Zone', value: rv <= 30 ? 'Oversold' : rv >= 70 ? 'Overbought' : 'Neutral' },
          { label: 'RSI change', value: `${(rv - rPrev >= 0 ? '+' : '') + (rv - rPrev).toFixed(1)}` },
          { label: 'EMA 50', value: e50v > c.close ? 'Price below (counter-trend hedge)' : 'Price above' },
        ];

        if (rv > 30 && rPrev <= 30) {
          const depth = clamp(30 - rPrev, 0, 20);
          return longSetup(c.close, a, 1.5, 2, { action: 'BUY', confidence: 62 + depth * 0.8, condition: 'Oversold reversal', reasons: [`RSI(14) reclaimed 30 from ${rPrev.toFixed(1)} to ${rv.toFixed(1)}.`, 'Selling pressure is exhausted — mean-reversion long triggered.', 'Stop 1.5×ATR, target 2R.'], metrics });
        }
        if (rv < 70 && rPrev >= 70) {
          const depth = clamp(rPrev - 70, 0, 20);
          return shortSetup(c.close, a, 1.5, 2, { action: 'SELL', confidence: 62 + depth * 0.8, condition: 'Overbought reversal', reasons: [`RSI(14) lost 70 from ${rPrev.toFixed(1)} to ${rv.toFixed(1)}.`, 'Buying pressure is exhausted — mean-reversion short triggered.', 'Stop 1.5×ATR, target 2R.'], metrics });
        }
        if (rv <= 30) {
          return longSetup(clamp(c.close, c.low, c.low + a), a, 1.5, 2, { action: 'WAIT', confidence: 48, condition: 'Oversold — awaiting reversal trigger', reasons: [`RSI(14) at ${rv.toFixed(1)} is oversold but has not reclaimed 30.`, 'Catching a falling oscillator is avoided until it turns.'], metrics, trigger: 'RSI(14) crosses back above 30' });
        }
        if (rv >= 70) {
          return shortSetup(clamp(c.close, c.high - a, c.high), a, 1.5, 2, { action: 'WAIT', confidence: 48, condition: 'Overbought — awaiting reversal trigger', reasons: [`RSI(14) at ${rv.toFixed(1)} is overbought but has not lost 70.`, 'Strength can persist; wait for the boundary loss.'], metrics, trigger: 'RSI(14) crosses back below 70' });
        }
        if (rv >= 45 && rv <= 55) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.5, takeProfit: c.close + a * 3, confidence: 34, condition: 'Consolidation — RSI equilibrium', reasons: [`RSI(14) at ${rv.toFixed(1)} sits in the 45–55 equilibrium band.`, 'No momentum imbalance to revert from.'], metrics, trigger: 'RSI leaving the 45–55 band and tagging 30 or 70' });
        }
        return rv < 45
          ? shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 44, condition: 'Weak momentum, not yet oversold', reasons: [`RSI(14) at ${rv.toFixed(1)} is below equilibrium but above 30.`, 'Wait for an oversold tag and reclaim, or a break under 30.'], metrics, trigger: 'RSI tags 30 then reclaims it (long) or breaks down through 30' })
          : longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 44, condition: 'Strong momentum, not yet overbought', reasons: [`RSI(14) at ${rv.toFixed(1)} is above equilibrium but below 70.`, 'Wait for an overbought tag and loss of 70, or a break above 70.'], metrics, trigger: 'RSI tags 70 then loses it (short) or breaks up through 70' });
      },
    };
  },
};

// 10 --------------------------------------------------------------------------
const stochasticReversal: StrategyDefinition = {
  id: 'stochastic-reversal',
  number: 10,
  name: 'Stochastic %K/%D Reversal',
  shortName: 'Stochastic',
  category: 'Oscillator',
  description: 'Slow stochastic (14,3,3) crossover model that only accepts crosses occurring inside oversold or overbought zones.',
  methodology: 'BUY when %K crosses above %D with %K below 25; SELL when %K crosses below %D with %K above 75. Stop 1.4×ATR, target 2R.',
  bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const st = stochastic(candles, 14, 3, 3);
    const atrS = atr(candles, 14);
    const warmup = 25;

    return {
      warmup,
      series: { '%K': st.k, '%D': st.d },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up slow stochastic (14,3,3).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const k = st.k[i];
        const d = st.d[i];
        const kPrev = st.k[i - 1];
        const dPrev = st.d[i - 1];
        if (k === null || d === null || kPrev === null || dPrev === null) return noSetup('Stochastic unavailable.');
        const metrics = [
          { label: '%K / %D', value: `${k.toFixed(1)} / ${d.toFixed(1)}` },
          { label: 'Zone', value: k <= 20 ? 'Oversold' : k >= 80 ? 'Overbought' : 'Mid-range' },
          { label: 'K–D spread', value: `${(k - d >= 0 ? '+' : '') + (k - d).toFixed(1)}` },
          { label: 'ATR 14', value: a.toFixed(5) },
        ];
        const crossedUp = kPrev <= dPrev && k > d;
        const crossedDown = kPrev >= dPrev && k < d;

        if (crossedUp && k <= 25) {
          return longSetup(c.close, a, 1.4, 2, { action: 'BUY', confidence: 60 + (25 - k) * 0.9, condition: 'Oversold %K/%D bullish cross', reasons: [`%K crossed above %D at ${k.toFixed(1)} inside the oversold zone.`, 'Downside exhaustion confirmed by the faster line turning up.', 'Stop 1.4×ATR, target 2R.'], metrics });
        }
        if (crossedDown && k >= 75) {
          return shortSetup(c.close, a, 1.4, 2, { action: 'SELL', confidence: 60 + (k - 75) * 0.9, condition: 'Overbought %K/%D bearish cross', reasons: [`%K crossed below %D at ${k.toFixed(1)} inside the overbought zone.`, 'Upside exhaustion confirmed by the faster line turning down.', 'Stop 1.4×ATR, target 2R.'], metrics });
        }
        if (k < 20 && k <= d) {
          return longSetup(c.close, a, 1.4, 2, { action: 'WAIT', confidence: 46, condition: 'Oversold — no bullish cross yet', reasons: [`%K at ${k.toFixed(1)} remains pinned below %D in oversold territory.`, 'Wait for the bullish crossover before acting.'], metrics, trigger: '%K crosses above %D while at or below 25' });
        }
        if (k > 80 && k >= d) {
          return shortSetup(c.close, a, 1.4, 2, { action: 'WAIT', confidence: 46, condition: 'Overbought — no bearish cross yet', reasons: [`%K at ${k.toFixed(1)} remains pinned above %D in overbought territory.`, 'Wait for the bearish crossover before acting.'], metrics, trigger: '%K crosses below %D while at or above 75' });
        }
        if (Math.abs(k - d) < 4 && k > 40 && k < 60) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.4, takeProfit: c.close + a * 2.8, confidence: 32, condition: 'Consolidation — flat stochastic mid-range', reasons: ['%K and %D are intertwined in the mid-range.', 'No extreme to fade and no momentum to follow.'], metrics, trigger: 'Stochastic pushing into or out of the 25/75 zones with a cross' });
        }
        return k > d
          ? longSetup(c.close, a, 1.4, 2, { action: 'WAIT', confidence: 42, condition: 'Bullish stochastic momentum, no zone trigger', reasons: ['%K is above %D but the cross did not occur at an extreme.', 'Wait for an oversold setup or a confirmed overbought reversal.'], metrics, trigger: 'Bullish cross at or below 25, or bearish cross at or above 75' })
          : shortSetup(c.close, a, 1.4, 2, { action: 'WAIT', confidence: 42, condition: 'Bearish stochastic momentum, no zone trigger', reasons: ['%K is below %D but the cross did not occur at an extreme.', 'Wait for an overbought setup or a confirmed oversold reversal.'], metrics, trigger: 'Bearish cross at or above 75, or bullish cross at or below 25' });
      },
    };
  },
};

// 11 --------------------------------------------------------------------------
const bollingerReversion: StrategyDefinition = {
  id: 'bollinger-reversion',
  number: 11,
  name: 'Bollinger Band Mean Reversion',
  shortName: 'Bollinger MR',
  category: 'Oscillator',
  description: 'Fades band pierces that close back inside the 20-period, 2σ Bollinger envelope; compressed envelopes are flagged as consolidation.',
  methodology: 'BUY when price pierces the lower band and closes back above it; SELL mirrored at the upper band. Target is the 20-SMA (minimum 1.5R), stop 1.3×ATR. A band width under 0.6× its 50-bar average is a squeeze.',
  bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const n = candles.length;
    const cl = closes(candles);
    const bb = bollinger(cl, 20, 2);
    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);
    const width: MaybeNum[] = new Array(n).fill(null);
    for (let i = 0; i < n; i += 1) {
      const u = bb.upper[i];
      const l = bb.lower[i];
      const m = bb.middle[i];
      width[i] = u !== null && l !== null && m !== null && m !== 0 ? (u - l) / m : null;
    }
    const widthAvg = sma(width, 50);
    const warmup = 62;

    const reversionLevels = (entry: number, a: number, isLong: boolean, mid: number | null) => {
      if (isLong) {
        const sl = entry - a * 1.3;
        const risk = entry - sl;
        const tp = Math.max(mid !== null ? mid : 0, entry + risk * 1.5);
        return { sl, tp };
      }
      const sl = entry + a * 1.3;
      const risk = sl - entry;
      const tp = Math.min(mid !== null ? mid : Infinity, entry - risk * 1.5);
      return { sl, tp };
    };

    return {
      warmup,
      series: { 'BB Upper': bb.upper, 'BB Middle': bb.middle, 'BB Lower': bb.lower },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up Bollinger Bands (20, 2σ) and band-width average.');
        const c = candles[i];
        const prev = candles[i - 1];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 15);
        const u = bb.upper[i];
        const m = bb.middle[i];
        const l = bb.lower[i];
        const uPrev = bb.upper[i - 1];
        const lPrev = bb.lower[i - 1];
        if (u === null || m === null || l === null || uPrev === null || lPrev === null) return noSetup('Bollinger Bands unavailable.');
        const w = width[i];
        const wAvg = widthAvg[i];
        const squeeze = w !== null && wAvg !== null && w < wAvg * 0.6;
        const metrics = [
          { label: 'Upper / Mid / Lower', value: `${fmtNum(u, 5)} / ${fmtNum(m, 5)} / ${fmtNum(l, 5)}` },
          { label: 'Band width', value: w !== null && wAvg !== null ? `${(w * 100).toFixed(2)}% (avg ${(wAvg * 100).toFixed(2)}%)` : '—' },
          { label: 'ADX 14', value: adxv.toFixed(1) },
          { label: 'Condition', value: squeeze ? 'Squeeze' : 'Normal expansion' },
        ];
        const confBase = 62 - Math.min(15, adxv * 0.3);

        if (prev.close <= lPrev && c.close > l) {
          const lv = reversionLevels(c.close, a, true, m);
          return buildSetup({ action: 'BUY', direction: 'long', entry: c.close, stopLoss: lv.sl, takeProfit: lv.tp, confidence: confBase + 6, condition: 'Lower-band pierce reclaimed', reasons: ['Price pierced the lower Bollinger band and closed back inside it.', 'Mean-reversion long targeting the 20-SMA envelope mid-line.', 'Stop 1.3×ATR; target at least 1.5R.'], metrics });
        }
        if (prev.close >= uPrev && c.close < u) {
          const lv = reversionLevels(c.close, a, false, m);
          return buildSetup({ action: 'SELL', direction: 'short', entry: c.close, stopLoss: lv.sl, takeProfit: lv.tp, confidence: confBase + 6, condition: 'Upper-band pierce rejected', reasons: ['Price pierced the upper Bollinger band and closed back inside it.', 'Mean-reversion short targeting the 20-SMA envelope mid-line.', 'Stop 1.3×ATR; target at least 1.5R.'], metrics });
        }
        if (c.close < l) {
          const lv = reversionLevels(c.close, a, true, m);
          return buildSetup({ action: 'WAIT', direction: 'long', entry: c.close, stopLoss: lv.sl, takeProfit: lv.tp, confidence: 45, condition: 'Below lower band — waiting for re-entry', reasons: ['Price is still closing below the lower band; the pierce is unresolved.', 'Await a close back inside the band before fading.'], metrics, trigger: `Close back above the lower band at ${l.toFixed(5)}` });
        }
        if (c.close > u) {
          const lv = reversionLevels(c.close, a, false, m);
          return buildSetup({ action: 'WAIT', direction: 'short', entry: c.close, stopLoss: lv.sl, takeProfit: lv.tp, confidence: 45, condition: 'Above upper band — waiting for re-entry', reasons: ['Price is still closing above the upper band; the breakout is unresolved.', 'Await a close back inside the band before fading.'], metrics, trigger: `Close back below the upper band at ${u.toFixed(5)}` });
        }
        if (squeeze) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.3, takeProfit: c.close + a * 2.6, confidence: 34, condition: 'Consolidation — Bollinger squeeze', reasons: ['Band width is under 60% of its 50-bar average.', 'Volatility compression precedes expansion — direction is unresolved.'], metrics, trigger: `Band width expanding above ${(wAvg !== null ? wAvg * 100 : 0).toFixed(2)}% with a close outside the bands` });
        }
        return c.close >= m
          ? buildSetup({ action: 'WAIT', direction: 'short', entry: c.close, stopLoss: c.close + a * 1.3, takeProfit: c.close - a * 2.2, confidence: 40, condition: 'Inside bands, above the mid-line', reasons: ['Price is inside the bands above the 20-SMA; no pierce to fade.', 'Wait for an upper-band tag or a close below the mid-line.'], metrics, trigger: `Upper band tag and rejection at ${u.toFixed(5)}, or close below mid-line ${m.toFixed(5)}` })
          : buildSetup({ action: 'WAIT', direction: 'long', entry: c.close, stopLoss: c.close - a * 1.3, takeProfit: c.close + a * 2.2, confidence: 40, condition: 'Inside bands, below the mid-line', reasons: ['Price is inside the bands below the 20-SMA; no pierce to fade.', 'Wait for a lower-band tag or a reclaim of the mid-line.'], metrics, trigger: `Lower band tag and reclaim at ${l.toFixed(5)}, or close above mid-line ${m.toFixed(5)}` });
      },
    };
  },
};

// 12 --------------------------------------------------------------------------
const cciReversal: StrategyDefinition = {
  id: 'cci-reversal',
  number: 12,
  name: 'CCI Cycle Reversal',
  shortName: 'CCI Reversal',
  category: 'Oscillator',
  description: 'Commodity Channel Index (20) cycle model using the ±100 trigger boundaries and ±200 extreme readings.',
  methodology: 'BUY when CCI(20) crosses back above -100; SELL when it loses +100. Readings beyond ±200 are overextended (wait). |CCI|<50 is consolidation. Stop 1.5×ATR, target 2R.',
  bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const cl = closes(candles);
    const cciS = cci(cl, 20);
    const atrS = atr(candles, 14);
    const warmup = 42;

    return {
      warmup,
      series: { 'CCI 20': cciS },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up CCI(20).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const v = cciS[i];
        const vPrev = cciS[i - 1];
        if (v === null || vPrev === null) return noSetup('CCI(20) unavailable.');
        const metrics = [
          { label: 'CCI 20', value: v.toFixed(1) },
          { label: 'Regime', value: Math.abs(v) > 200 ? 'Overextended' : v > 100 ? 'Overbought' : v < -100 ? 'Oversold' : 'Neutral' },
          { label: 'CCI change', value: `${(v - vPrev >= 0 ? '+' : '') + (v - vPrev).toFixed(1)}` },
          { label: 'ATR 14', value: a.toFixed(5) },
        ];
        const conf = 58 + Math.min(24, Math.abs(v) * 0.09);

        if (v > -100 && vPrev <= -100) {
          if (vPrev < -200) {
            return longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 47, condition: 'Deep oversold snapback', reasons: [`CCI reclaimed -100 from an extreme ${vPrev.toFixed(1)} reading.`, 'Violent snapbacks from beyond -200 often retest the low.'], metrics, trigger: 'Higher low in CCI after a retest, or close above the prior candle high' });
          }
          return longSetup(c.close, a, 1.5, 2, { action: 'BUY', confidence: conf, condition: 'CCI cycle low confirmed', reasons: ['CCI(20) crossed back above -100, confirming a cycle low.', 'Momentum is rotating upward from the oversold boundary.', 'Stop 1.5×ATR, target 2R.'], metrics });
        }
        if (v < 100 && vPrev >= 100) {
          if (vPrev > 200) {
            return shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 47, condition: 'Deep overbought snapback', reasons: [`CCI lost +100 from an extreme ${vPrev.toFixed(1)} reading.`, 'Violent snapbacks from beyond +200 often retest the high.'], metrics, trigger: 'Lower high in CCI after a retest, or close below the prior candle low' });
          }
          return shortSetup(c.close, a, 1.5, 2, { action: 'SELL', confidence: conf, condition: 'CCI cycle high confirmed', reasons: ['CCI(20) crossed back below +100, confirming a cycle high.', 'Momentum is rotating downward from the overbought boundary.', 'Stop 1.5×ATR, target 2R.'], metrics });
        }
        if (v < -200) {
          return longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 44, condition: 'Oversold extreme — not yet reversed', reasons: [`CCI at ${v.toFixed(1)} is beyond -200; selling is stretched.`, 'Wait for a cycle-low confirmation at -100.'], metrics, trigger: 'CCI(20) crossing back above -100' });
        }
        if (v > 200) {
          return shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 44, condition: 'Overbought extreme — not yet reversed', reasons: [`CCI at ${v.toFixed(1)} is beyond +200; buying is stretched.`, 'Wait for a cycle-high confirmation at +100.'], metrics, trigger: 'CCI(20) crossing back below +100' });
        }
        if (v < -100) {
          return longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 44, condition: 'Oversold — waiting for -100 reclaim', reasons: [`CCI at ${v.toFixed(1)} is below -100 but has not turned up through it.`, 'Await the cycle-low confirmation before entering.'], metrics, trigger: 'CCI(20) crossing back above -100' });
        }
        if (v > 100) {
          return shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 44, condition: 'Overbought — waiting for +100 loss', reasons: [`CCI at ${v.toFixed(1)} is above +100 but has not turned down through it.`, 'Await the cycle-high confirmation before entering.'], metrics, trigger: 'CCI(20) crossing back below +100' });
        }
        if (Math.abs(v) < 50) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.5, takeProfit: c.close + a * 3, confidence: 32, condition: 'Consolidation — CCI in the neutral band', reasons: [`CCI at ${v.toFixed(1)} is inside |50| — no cycle extreme.`, 'Range-bound conditions offer no channel breakout.'], metrics, trigger: 'CCI tagging ±100 and reversing, or breaking out with momentum' });
        }
        return v > 0
          ? longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 42, condition: 'Mild positive cycle, no confirmation', reasons: ['CCI is positive but has not crossed a ±100 boundary.', 'Wait for an extreme tag followed by a boundary cross.'], metrics, trigger: 'CCI tags +100 and reverses, or crosses -100 from oversold' })
          : shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 42, condition: 'Mild negative cycle, no confirmation', reasons: ['CCI is negative but has not crossed a ±100 boundary.', 'Wait for an extreme tag followed by a boundary cross.'], metrics, trigger: 'CCI tags -100 and reverses, or crosses +100 from overbought' });
      },
    };
  },
};

// 13 --------------------------------------------------------------------------
const williamsReversal: StrategyDefinition = {
  id: 'williams-r-reversal',
  number: 13,
  name: 'Williams %R Momentum Reversal',
  shortName: 'Williams %R',
  category: 'Oscillator',
  description: 'Williams %R (14) boundary model: buys the reclaim of -80 from oversold and sells the loss of -20 from overbought.',
  methodology: 'BUY when %R crosses above -80; SELL when it crosses below -20. A flat -60/-40 mid-band is consolidation. Stop 1.4×ATR, target 2.1R.',
  bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
  riskProfile: 'Aggressive',
  prepare(candles) {
    const cl = closes(candles);
    const wr = williamsR(candles, 14);
    const atrS = atr(candles, 14);
    const warmup = 22;

    return {
      warmup,
      series: { 'Williams %R 14': wr },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up Williams %R(14).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const v = wr[i];
        const vPrev = wr[i - 1];
        if (v === null || vPrev === null) return noSetup('Williams %R unavailable.');
        const metrics = [
          { label: 'Williams %R', value: v.toFixed(1) },
          { label: 'Zone', value: v <= -80 ? 'Oversold' : v >= -20 ? 'Overbought' : 'Mid-range' },
          { label: 'Change', value: `${(v - vPrev >= 0 ? '+' : '') + (v - vPrev).toFixed(1)}` },
          { label: 'ATR 14', value: a.toFixed(5) },
        ];

        if (v > -80 && vPrev <= -80) {
          return longSetup(c.close, a, 1.4, 2.1, { action: 'BUY', confidence: 60 + clamp(-80 - vPrev, 0, 15) * 1.1, condition: 'Oversold reclaim', reasons: ['%R crossed back above -80 from oversold territory.', 'Short-term selling pressure has been exhausted.', 'Stop 1.4×ATR, target 2.1R.'], metrics });
        }
        if (v < -20 && vPrev >= -20) {
          return shortSetup(c.close, a, 1.4, 2.1, { action: 'SELL', confidence: 60 + clamp(vPrev + 20, 0, 15) * 1.1, condition: 'Overbought rejection', reasons: ['%R crossed back below -20 from overbought territory.', 'Short-term buying pressure has been exhausted.', 'Stop 1.4×ATR, target 2.1R.'], metrics });
        }
        if (v <= -80) {
          return longSetup(c.close, a, 1.4, 2.1, { action: 'WAIT', confidence: 46, condition: 'Oversold — awaiting -80 reclaim', reasons: [`%R at ${v.toFixed(1)} is pinned in oversold territory.`, 'Wait for the oscillator to reclaim -80 before buying.'], metrics, trigger: 'Williams %R crossing back above -80' });
        }
        if (v >= -20) {
          return shortSetup(c.close, a, 1.4, 2.1, { action: 'WAIT', confidence: 46, condition: 'Overbought — awaiting -20 loss', reasons: [`%R at ${v.toFixed(1)} is pinned in overbought territory.`, 'Wait for the oscillator to lose -20 before selling.'], metrics, trigger: 'Williams %R crossing back below -20' });
        }
        if (v <= -40 && v >= -60) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.4, takeProfit: c.close + a * 2.8, confidence: 32, condition: 'Consolidation — %R mid-band', reasons: [`%R at ${v.toFixed(1)} sits inside the -60/-40 equilibrium band.`, 'No short-term imbalance to trade.'], metrics, trigger: 'Williams %R reaching -80 or -20 with a reversal cross' });
        }
        return v > -50
          ? shortSetup(c.close, a, 1.4, 2.1, { action: 'WAIT', confidence: 42, condition: 'Strong-but-not-overbought', reasons: ['%R is above -50 but has not reached the overbought trigger.', 'Wait for an overbought tag and loss of -20, or a break up through -20.'], metrics, trigger: '%R reaches -20 then crosses below it (short), or holds above -20' })
          : longSetup(c.close, a, 1.4, 2.1, { action: 'WAIT', confidence: 42, condition: 'Weak-but-not-oversold', reasons: ['%R is below -50 but has not reached the oversold trigger.', 'Wait for an oversold tag and reclaim of -80, or a break under -80.'], metrics, trigger: '%R reaches -80 then reclaims it (long), or holds below -80' });
      },
    };
  },
};

// 14 --------------------------------------------------------------------------
const macdHistogram: StrategyDefinition = {
  id: 'macd-histogram',
  number: 14,
  name: 'MACD Histogram Momentum',
  shortName: 'MACD Hist',
  category: 'Oscillator',
  description: 'Momentum acceleration model built on MACD(12,26,9) histogram zero-line crosses and momentum fade detection.',
  methodology: 'BUY when the histogram crosses above zero; SELL when it crosses below. Fading momentum or a flat histogram (<0.04×ATR) blocks entry. Stop 1.5×ATR, target 2.2R.',
  bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const cl = closes(candles);
    const m = macd(cl, 12, 26, 9);
    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);
    const warmup = 40;

    return {
      warmup,
      series: { MACD: m.macd, Signal: m.signal, Histogram: m.hist },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up MACD(12,26,9).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 15);
        const h = m.hist[i];
        const hPrev = m.hist[i - 1];
        const macdV = lastNum(m.macd, i, 0);
        const sigV = lastNum(m.signal, i, 0);
        if (h === null || hPrev === null) return noSetup('MACD histogram unavailable.');
        const thrust = Math.abs(h) / (a || 1);
        const metrics = [
          { label: 'MACD / Signal', value: `${fmtNum(macdV, 5)} / ${fmtNum(sigV, 5)}` },
          { label: 'Histogram', value: fmtNum(h, 6) },
          { label: 'Histogram thrust', value: `${thrust.toFixed(2)}×ATR` },
          { label: 'Direction', value: h > hPrev ? 'Expanding' : 'Fading' },
        ];
        const condition = conditionFromAdx(adxv);

        if (h > 0 && hPrev <= 0) {
          return longSetup(c.close, a, 1.5, 2.2, { action: 'BUY', confidence: 60 + Math.min(25, thrust * 40) + adxv * 0.2, condition, reasons: ['MACD histogram crossed above zero — bullish momentum acceleration.', `Thrust is ${thrust.toFixed(2)}×ATR with ADX at ${adxv.toFixed(1)}.`, 'Stop 1.5×ATR, target 2.2R.'], metrics });
        }
        if (h < 0 && hPrev >= 0) {
          return shortSetup(c.close, a, 1.5, 2.2, { action: 'SELL', confidence: 60 + Math.min(25, thrust * 40) + adxv * 0.2, condition, reasons: ['MACD histogram crossed below zero — bearish momentum acceleration.', `Thrust is ${thrust.toFixed(2)}×ATR with ADX at ${adxv.toFixed(1)}.`, 'Stop 1.5×ATR, target 2.2R.'], metrics });
        }
        if (thrust < 0.04) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.5, takeProfit: c.close + a * 3.3, confidence: 34, condition: 'Consolidation — flat MACD histogram', reasons: [`Histogram is only ${thrust.toFixed(2)}×ATR — momentum is dormant.`, 'No acceleration to trade.'], metrics, trigger: 'Histogram expanding beyond 0.1×ATR and crossing zero' });
        }
        if (h > 0) {
          if (h > hPrev) {
            return longSetup(c.close, a, 1.5, 2.2, { action: 'WAIT', confidence: 48, condition, reasons: ['Histogram is positive and expanding but has not freshly crossed zero.', 'Trend momentum is intact; prefer a pullback or fresh zero-line cross.'], metrics, trigger: 'Pullback where the histogram stays above zero, or a fresh zero-line cross' });
          }
          return buildSetup({ action: 'WAIT', direction: 'long', entry: c.close, stopLoss: c.close - a * 1.5, takeProfit: c.close + a * 3.3, confidence: 40, condition: 'Bullish momentum fading', reasons: ['Histogram remains positive but is contracting versus the prior bar.', 'Momentum is losing power — no fresh entry.'], metrics, trigger: 'Histogram re-expanding or crossing below zero' });
        }
        if (h < hPrev) {
          return shortSetup(c.close, a, 1.5, 2.2, { action: 'WAIT', confidence: 48, condition, reasons: ['Histogram is negative and expanding but has not freshly crossed zero.', 'Bearish momentum is intact; prefer a rally or fresh zero-line cross.'], metrics, trigger: 'Rally where the histogram stays below zero, or a fresh zero-line cross' });
        }
        return buildSetup({ action: 'WAIT', direction: 'short', entry: c.close, stopLoss: c.close + a * 1.5, takeProfit: c.close - a * 3.3, confidence: 40, condition: 'Bearish momentum fading', reasons: ['Histogram remains negative but is contracting versus the prior bar.', 'Selling pressure is losing power — no fresh entry.'], metrics, trigger: 'Histogram re-expanding downward or crossing above zero' });
      },
    };
  },
};

// 15 --------------------------------------------------------------------------
function buildStochRsi(closesArr: MaybeNum[], rsiPeriod: number, stochPeriod: number, kSmooth: number, dSmooth: number) {
  const r = rsi(closesArr, rsiPeriod);
  const n = closesArr.length;
  const raw: MaybeNum[] = new Array(n).fill(null);
  for (let i = 0; i < n; i += 1) {
    if (r[i] === null) continue;
    let lo = Infinity;
    let hi = -Infinity;
    let count = 0;
    for (let j = Math.max(0, i - stochPeriod + 1); j <= i; j += 1) {
      const v = r[j];
      if (v !== null) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
        count += 1;
      }
    }
    if (count < stochPeriod) continue;
    raw[i] = hi - lo > 0 ? ((r[i] as number) - lo) / (hi - lo) * 100 : 50;
  }
  const k = sma(raw, kSmooth);
  const d = sma(k, dSmooth);
  return { k, d, rsiSeries: r };
}

const stochRsi: StrategyDefinition = {
  id: 'stoch-rsi',
  number: 15,
  name: 'Stochastic RSI Reversal',
  shortName: 'Stoch RSI',
  category: 'Oscillator',
  description: 'Fast-oscillator model applying the stochastic transform to RSI(14), then smoothing %K and %D for crossover timing.',
  methodology: 'BUY when smoothed %K crosses above %D at or below 25; SELL when it crosses below %D at or above 75. Stop 1.5×ATR, target 2R.',
  bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
  riskProfile: 'Aggressive',
  prepare(candles) {
    const cl = closes(candles);
    const sr = buildStochRsi(cl, 14, 14, 3, 3);
    const atrS = atr(candles, 14);
    const warmup = 52;

    return {
      warmup,
      series: { 'StochRSI %K': sr.k, 'StochRSI %D': sr.d },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up Stochastic RSI (14,14,3,3).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const k = sr.k[i];
        const d = sr.d[i];
        const kPrev = sr.k[i - 1];
        const dPrev = sr.d[i - 1];
        const rv = lastNum(sr.rsiSeries, i, 50);
        if (k === null || d === null || kPrev === null || dPrev === null) return noSetup('Stochastic RSI unavailable.');
        const metrics = [
          { label: '%K / %D', value: `${k.toFixed(1)} / ${d.toFixed(1)}` },
          { label: 'Underlying RSI 14', value: rv.toFixed(1) },
          { label: 'Zone', value: k <= 20 ? 'Oversold' : k >= 80 ? 'Overbought' : 'Mid-range' },
          { label: 'K–D spread', value: `${(k - d >= 0 ? '+' : '') + (k - d).toFixed(1)}` },
        ];
        const up = kPrev <= dPrev && k > d;
        const down = kPrev >= dPrev && k < d;

        if (up && k <= 25) {
          return longSetup(c.close, a, 1.5, 2, { action: 'BUY', confidence: 60 + clamp(25 - k, 0, 25) * 0.9, condition: 'Oversold StochRSI bullish cross', reasons: [`StochRSI %K crossed above %D at ${k.toFixed(1)} in the oversold zone.`, 'Fast momentum is turning up from an extreme.', 'Stop 1.5×ATR, target 2R.'], metrics });
        }
        if (down && k >= 75) {
          return shortSetup(c.close, a, 1.5, 2, { action: 'SELL', confidence: 60 + clamp(k - 75, 0, 25) * 0.9, condition: 'Overbought StochRSI bearish cross', reasons: [`StochRSI %K crossed below %D at ${k.toFixed(1)} in the overbought zone.`, 'Fast momentum is turning down from an extreme.', 'Stop 1.5×ATR, target 2R.'], metrics });
        }
        if (k < 20) {
          return longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 46, condition: 'Oversold — awaiting bullish cross', reasons: [`%K at ${k.toFixed(1)} is pinned in the oversold zone.`, 'Wait for %K to cross above %D before acting.'], metrics, trigger: '%K crossing above %D while at or below 25' });
        }
        if (k > 80) {
          return shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 46, condition: 'Overbought — awaiting bearish cross', reasons: [`%K at ${k.toFixed(1)} is pinned in the overbought zone.`, 'Wait for %K to cross below %D before acting.'], metrics, trigger: '%K crossing below %D while at or above 75' });
        }
        if (Math.abs(k - d) < 5 && k > 40 && k < 60) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.5, takeProfit: c.close + a * 3, confidence: 32, condition: 'Consolidation — StochRSI mid-range', reasons: ['%K and %D are entangled around the mid-range.', 'No extreme momentum to act on.'], metrics, trigger: 'StochRSI reaching the 25/75 zones with a cross' });
        }
        return k > d
          ? longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 42, condition: 'Bullish fast momentum, off-extreme', reasons: ['%K is above %D but not at an oversold extreme.', 'Wait for an oversold cross or an overbought rejection.'], metrics, trigger: 'Bullish cross at or below 25, or bearish cross at or above 75' })
          : shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 42, condition: 'Bearish fast momentum, off-extreme', reasons: ['%K is below %D but not at an overbought extreme.', 'Wait for an overbought cross or an oversold reclaim.'], metrics, trigger: 'Bearish cross at or above 75, or bullish cross at or below 25' });
      },
    };
  },
};

// 16 --------------------------------------------------------------------------
function findPivots(candles: Candle[], i: number, lookback: number, kind: 'high' | 'low', count: number): number[] {
  const found: number[] = [];
  const start = Math.max(2, i - lookback);
  for (let j = i - 2; j >= start && found.length < count; j -= 1) {
    let isPivot = true;
    for (let k = j - 2; k <= j + 2; k += 1) {
      if (k === j) continue;
      if (kind === 'high' && candles[k].high > candles[j].high) { isPivot = false; break; }
      if (kind === 'low' && candles[k].low < candles[j].low) { isPivot = false; break; }
    }
    if (isPivot) found.push(j);
  }
  return found;
}

const divergenceDetector: StrategyDefinition = {
  id: 'divergence-detector',
  number: 16,
  name: 'RSI Divergence Detector',
  shortName: 'Divergence',
  category: 'Oscillator',
  description: 'Compares consecutive confirmed swing pivots in price against the RSI(14) reading at those pivots to detect regular divergences.',
  methodology: 'Bullish: a confirmed lower swing low in price with a higher RSI low → BUY. Bearish: a confirmed higher swing high with a lower RSI high → SELL. Stop measured from the swing extreme (min 1.6×ATR), target 2R.',
  bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const cl = closes(candles);
    const r = rsi(cl, 14);
    const atrS = atr(candles, 14);
    const warmup = 60;

    return {
      warmup,
      series: { 'RSI 14': r },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up RSI(14) and swing-pivot scanner.');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const rv = lastNum(r, i, 50);
        const metrics = [
          { label: 'RSI 14', value: rv.toFixed(1) },
          { label: 'Pivot scan', value: '2-bar fractal (confirmed)' },
          { label: 'Lookback', value: '70 bars' },
          { label: 'ATR 14', value: a.toFixed(5) },
        ];

        const highs = findPivots(candles, i, 70, 'high', 2);
        const lows = findPivots(candles, i, 70, 'low', 2);

        if (highs.length === 2) {
          const [p2, p1] = highs;
          const r1 = r[p1];
          const r2 = r[p2];
          if (r1 !== null && r2 !== null && candles[p2].high > candles[p1].high && r2 < r1 - 1.5) {
            const fresh = p2 === i - 2;
            const sl = candles[p2].high + a * 0.6;
            const risk = Math.max(sl - c.close, a * 1.2);
            const conf = clamp(62 + (r1 - r2 - 1.5) * 4, 0, 90);
            if (fresh && sl > c.close) {
              return buildSetup({ action: 'SELL', direction: 'short', entry: c.close, stopLoss: sl, takeProfit: c.close - risk * 2, confidence: conf, condition: 'Bearish RSI divergence confirmed', reasons: [`Pivot high ${p2} made a higher price high than pivot ${p1} while RSI fell from ${r1.toFixed(1)} to ${r2.toFixed(1)}.`, 'Momentum is not confirming the new high — bearish divergence.', 'Stop 0.6×ATR beyond the swing high; target 2R.'], metrics, markers: [{ index: p1, price: candles[p1].high, kind: 'bear' }, { index: p2, price: candles[p2].high, kind: 'bear' }] });
            }
            return buildSetup({ action: 'WAIT', direction: 'short', entry: c.close, stopLoss: sl, takeProfit: c.close - risk * 2, confidence: conf - 12, condition: 'Bearish divergence in play (not fresh)', reasons: [`RSI(14) at ${r2.toFixed(1)} is below its reading at the prior higher price high (${r1.toFixed(1)}).`, 'Divergence was confirmed earlier; wait for a fresh confirmation or breakdown.'], metrics, trigger: `Break below the intervening swing low ${fmtNum(Math.min(candles[p1].low, candles[p2].low), 5)}` });
          }
        }

        if (lows.length === 2) {
          const [p2, p1] = lows;
          const r1 = r[p1];
          const r2 = r[p2];
          if (r1 !== null && r2 !== null && candles[p2].low < candles[p1].low && r2 > r1 + 1.5) {
            const fresh = p2 === i - 2;
            const sl = candles[p2].low - a * 0.6;
            const risk = Math.max(c.close - sl, a * 1.2);
            const conf = clamp(62 + (r2 - r1 - 1.5) * 4, 0, 90);
            if (fresh && sl < c.close) {
              return buildSetup({ action: 'BUY', direction: 'long', entry: c.close, stopLoss: sl, takeProfit: c.close + risk * 2, confidence: conf, condition: 'Bullish RSI divergence confirmed', reasons: [`Pivot low ${p2} made a lower price low than pivot ${p1} while RSI rose from ${r1.toFixed(1)} to ${r2.toFixed(1)}.`, 'Selling pressure is fading — bullish divergence.', 'Stop 0.6×ATR beyond the swing low; target 2R.'], metrics, markers: [{ index: p1, price: candles[p1].low, kind: 'bull' }, { index: p2, price: candles[p2].low, kind: 'bull' }] });
            }
            return buildSetup({ action: 'WAIT', direction: 'long', entry: c.close, stopLoss: sl, takeProfit: c.close + risk * 2, confidence: conf - 12, condition: 'Bullish divergence in play (not fresh)', reasons: [`RSI(14) at ${r2.toFixed(1)} is above its reading at the prior lower price low (${r1.toFixed(1)}).`, 'Divergence was confirmed earlier; wait for a fresh confirmation or breakout.'], metrics, trigger: `Break above the intervening swing high ${fmtNum(Math.max(candles[p1].high, candles[p2].high), 5)}` });
          }
        }

        if (highs.length === 2 && lows.length === 2 && Math.abs(highs[0] - lows[0]) <= 3) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.6, takeProfit: c.close + a * 3.2, confidence: 32, condition: 'Consolidation — overlapping swings', reasons: ['Recent swing highs and lows overlap within 3 bars.', 'Range contraction offers no clean divergence structure.'], metrics, trigger: 'Distinct swing pivots forming with divergent RSI readings' });
        }

        return buildSetup({ action: 'WAIT', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.6, takeProfit: c.close + a * 3.2, confidence: 40, condition: 'No confirmed divergence', reasons: ['Swing pivots found, but price and RSI are not diverging.', 'Monitor for a higher high / lower RSI or lower low / higher RSI pair.'], metrics, trigger: 'Confirmed second pivot with at least 1.5 RSI points of divergence' });
      },
    };
  },
};

export const OSCILLATOR_STRATEGIES: StrategyDefinition[] = [
  rsiReversal,
  stochasticReversal,
  bollingerReversion,
  cciReversal,
  williamsReversal,
  macdHistogram,
  stochRsi,
  divergenceDetector,
];
