// TREND strategy group — 8 independent engines.
// Each strategy performs its own indicator calculation and rule evaluation.

import type { StrategyDefinition } from '../types';
import { adx, atr, closes, crossedAbove, crossedBelow, ema, psar, resample, roc } from '../indicators';
import { atrAt, buildSetup, clamp, conditionFromAdx, fmtNum, lastNum, longSetup, noSetup, pct, shortSetup } from './helpers';

// 1 ---------------------------------------------------------------------------
const emaCrossover: StrategyDefinition = {
  id: 'ema-crossover',
  number: 1,
  name: 'EMA 9/21 Crossover',
  shortName: 'EMA Cross',
  category: 'Trend',
  description: 'Classic short-term trend trigger: a fresh cross of the 9-period EMA over the 21-period EMA, filtered by ADX.',
  methodology: 'EMA(9) crosses EMA(21). Entry on the cross close, stop 1.5×ATR(14), target 2R. ADX(14) below 15 marks consolidation and blocks entry.',
  bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const cl = closes(candles);
    const e9 = ema(cl, 9);
    const e21 = ema(cl, 21);
    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);
    const warmup = 30;

    return {
      warmup,
      series: { 'EMA 9': e9, 'EMA 21': e21 },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up EMA(9/21) and ADX(14).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 16);
        const e9v = lastNum(e9, i, c.close);
        const e21v = lastNum(e21, i, c.close);
        const bullish = e9v > e21v;
        const metrics = [
          { label: 'EMA 9', value: fmtNum(e9v, 5) },
          { label: 'EMA 21', value: fmtNum(e21v, 5) },
          { label: 'ADX 14', value: adxv.toFixed(1) },
          { label: 'ATR 14', value: a.toFixed(5) },
        ];
        const condition = conditionFromAdx(adxv);
        const upCross = crossedAbove(e9, e21, i);
        const downCross = crossedBelow(e9, e21, i);
        const separation = Math.abs(e9v - e21v) / (a || 1);
        const confidence = 55 + Math.min(22, Math.max(0, adxv - 12)) + Math.min(13, separation * 30);

        if (upCross || downCross) {
          const isLong = upCross;
          if (adxv < 15) {
            return isLong
              ? longSetup(c.close, a, 1.5, 2, { action: 'CONSOLIDATION', confidence: 40, condition, reasons: ['Bullish EMA cross inside a low-ADX consolidation.', 'Trend filter blocks the signal until ADX confirms.'], metrics, trigger: 'ADX(14) above 18 and EMA(9) holds above EMA(21)' })
              : shortSetup(c.close, a, 1.5, 2, { action: 'CONSOLIDATION', confidence: 40, condition, reasons: ['Bearish EMA cross inside a low-ADX consolidation.', 'Trend filter blocks the signal until ADX confirms.'], metrics, trigger: 'ADX(14) above 18 and EMA(9) holds below EMA(21)' });
          }
          return isLong
            ? longSetup(c.close, a, 1.5, 2, { action: 'BUY', confidence, condition, reasons: ['EMA(9) crossed above EMA(21) on the current candle.', `ADX at ${adxv.toFixed(1)} supports trend continuation.`, `Risk defined at 1.5×ATR; target is 2R.`], metrics })
            : shortSetup(c.close, a, 1.5, 2, { action: 'SELL', confidence, condition, reasons: ['EMA(9) crossed below EMA(21) on the current candle.', `ADX at ${adxv.toFixed(1)} supports trend continuation.`, `Risk defined at 1.5×ATR; target is 2R.`], metrics });
        }

        if (separation < 0.15) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.5, takeProfit: c.close + a * 3, confidence: 35, condition: 'Consolidation — compressed EMAs', reasons: ['EMA(9) and EMA(21) are compressed inside 0.15×ATR.', 'No directional edge until a cross expands.'], metrics, trigger: `Wait for a decisive EMA cross outside the ${a.toFixed(5)} ATR band` });
        }

        return bullish
          ? longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 48, condition, reasons: ['EMA(9) remains above EMA(21) but no fresh cross on this bar.', 'Trend bias is bullish; await a fresh trigger or pullback entry.'], metrics, trigger: 'Fresh EMA(9) cross above EMA(21) or pullback close above EMA(21)' })
          : shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 48, condition, reasons: ['EMA(9) remains below EMA(21) but no fresh cross on this bar.', 'Trend bias is bearish; await a fresh trigger or rally entry.'], metrics, trigger: 'Fresh EMA(9) cross below EMA(21) or rally close below EMA(21)' });
      },
    };
  },
};

// 2 ---------------------------------------------------------------------------
const goldenDeathCross: StrategyDefinition = {
  id: 'golden-death-cross',
  number: 2,
  name: 'Golden / Death Cross',
  shortName: 'Golden Cross',
  category: 'Trend',
  description: 'Long-horizon trend regime model built on the 50/200 EMA relationship with a recent-cross confirmation window.',
  methodology: 'EMA(50) crossing above EMA(200) is a golden cross (long regime); crossing below is a death cross (short regime). Entry close, stop 2×ATR(14), target 2.2R.',
  bestTimeframes: ['H1', 'H4', 'D1', 'W1'],
  riskProfile: 'Conservative',
  prepare(candles) {
    const cl = closes(candles);
    const e50 = ema(cl, 50);
    const e200 = ema(cl, 200);
    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);
    const warmup = 205;

    return {
      warmup,
      series: { 'EMA 50': e50, 'EMA 200': e200 },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up EMA(50/200) regime — needs 200+ candles.');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 15);
        const e50v = lastNum(e50, i, c.close);
        const e200v = lastNum(e200, i, c.close);
        const metrics = [
          { label: 'EMA 50', value: fmtNum(e50v, 5) },
          { label: 'EMA 200', value: fmtNum(e200v, 5) },
          { label: 'ADX 14', value: adxv.toFixed(1) },
          { label: 'Regime gap', value: `${(Math.abs(e50v - e200v) / (a || 1)).toFixed(2)}×ATR` },
        ];
        const condition = conditionFromAdx(adxv);
        let freshUp = false;
        let freshDown = false;
        for (let j = Math.max(1, i - 2); j <= i; j += 1) {
          if (crossedAbove(e50, e200, j)) freshUp = true;
          if (crossedBelow(e50, e200, j)) freshDown = true;
        }
        const bullishRegime = e50v > e200v;
        const confidence = 58 + Math.min(25, adxv * 0.6) + (bullishRegime || !bullishRegime ? 4 : 0);

        if (freshUp && !freshDown) {
          if (adxv < 15) {
            return longSetup(c.close, a, 2, 2.2, { action: 'CONSOLIDATION', confidence: 42, condition, reasons: ['Golden cross printed but ADX shows no trend energy.', 'Regime change needs momentum confirmation.'], metrics, trigger: 'ADX(14) above 18 after the 50/200 cross' });
          }
          return longSetup(c.close, a, 2, 2.2, { action: 'BUY', confidence, condition, reasons: ['EMA(50) crossed above EMA(200) within the last 3 bars.', 'Long-term trend regime has flipped bullish.', 'Stop at 2×ATR keeps the position outside short-term noise.'], metrics });
        }
        if (freshDown && !freshUp) {
          if (adxv < 15) {
            return shortSetup(c.close, a, 2, 2.2, { action: 'CONSOLIDATION', confidence: 42, condition, reasons: ['Death cross printed but ADX shows no trend energy.', 'Regime change needs momentum confirmation.'], metrics, trigger: 'ADX(14) above 18 after the 50/200 cross' });
          }
          return shortSetup(c.close, a, 2, 2.2, { action: 'SELL', confidence, condition, reasons: ['EMA(50) crossed below EMA(200) within the last 3 bars.', 'Long-term trend regime has flipped bearish.', 'Stop at 2×ATR keeps the position outside short-term noise.'], metrics });
        }

        return bullishRegime
          ? longSetup(c.close, a, 2, 2.2, { action: 'WAIT', confidence: 50, condition, reasons: ['EMA(50) is above EMA(200): long-term regime remains bullish.', 'No fresh cross inside the 3-bar confirmation window.'], metrics, trigger: 'Fresh golden cross or pullback toward EMA(50) holding above EMA(200)' })
          : shortSetup(c.close, a, 2, 2.2, { action: 'WAIT', confidence: 50, condition, reasons: ['EMA(50) is below EMA(200): long-term regime remains bearish.', 'No fresh cross inside the 3-bar confirmation window.'], metrics, trigger: 'Fresh death cross or rally toward EMA(50) rejecting EMA(200)' });
      },
    };
  },
};

// 3 ---------------------------------------------------------------------------
const maRibbon: StrategyDefinition = {
  id: 'ma-ribbon',
  number: 3,
  name: 'Moving Average Ribbon',
  shortName: 'MA Ribbon',
  category: 'Trend',
  description: 'Five-EMA ribbon (8/13/21/34/55) that detects full trend alignment and flags compressed, interleaved ribbons as consolidation.',
  methodology: 'Ribbon counts as bullish when EMA8>13>21>34>55 and the close is above EMA8; bearish when reversed. A flip into alignment from a non-aligned bar is actionable; stop 1.6×ATR, target 2R.',
  bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const cl = closes(candles);
    const e8 = ema(cl, 8);
    const e13 = ema(cl, 13);
    const e21 = ema(cl, 21);
    const e34 = ema(cl, 34);
    const e55 = ema(cl, 55);
    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);
    const warmup = 62;

    const ribbonState = (i: number): 'bull' | 'bear' | 'mixed' => {
      const vals = [lastNum(e8, i), lastNum(e13, i), lastNum(e21, i), lastNum(e34, i), lastNum(e55, i)];
      const close = candles[i].close;
      if (vals.every((v, idx) => idx === 0 || vals[idx - 1] > v) && close > vals[0]) return 'bull';
      if (vals.every((v, idx) => idx === 0 || vals[idx - 1] < v) && close < vals[0]) return 'bear';
      return 'mixed';
    };

    return {
      warmup,
      series: { 'EMA 8': e8, 'EMA 13': e13, 'EMA 21': e21, 'EMA 34': e34, 'EMA 55': e55 },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up five-EMA ribbon (8/13/21/34/55).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 15);
        const state = ribbonState(i);
        const prevState = ribbonState(i - 1);
        const spread = (lastNum(e8, i) - lastNum(e55, i)) / (a || 1);
        const metrics = [
          { label: 'EMA 8 / 55', value: `${fmtNum(e8[i], 5)} / ${fmtNum(e55[i], 5)}` },
          { label: 'Ribbon spread', value: `${spread.toFixed(2)}×ATR` },
          { label: 'ADX 14', value: adxv.toFixed(1) },
          { label: 'Alignment', value: state === 'bull' ? 'Bullish stack' : state === 'bear' ? 'Bearish stack' : 'Interleaved' },
        ];
        const confidence = clamp(62 + adxv * 0.5 + Math.min(12, Math.abs(spread) * 8), 0, 95);
        const condition = conditionFromAdx(adxv);

        if (state === 'bull' && prevState !== 'bull') {
          return longSetup(c.close, a, 1.6, 2, { action: 'BUY', confidence, condition, reasons: ['EMA ribbon stacked bullishly (8>13>21>34>55) with price above EMA8.', 'Alignment flipped from a mixed ribbon on this bar.', 'Stop 1.6×ATR below entry; target 2R.'], metrics });
        }
        if (state === 'bear' && prevState !== 'bear') {
          return shortSetup(c.close, a, 1.6, 2, { action: 'SELL', confidence, condition, reasons: ['EMA ribbon stacked bearishly (8<13<21<34<55) with price below EMA8.', 'Alignment flipped from a mixed ribbon on this bar.', 'Stop 1.6×ATR above entry; target 2R.'], metrics });
        }
        if (state === 'mixed') {
          if (Math.abs(spread) < 0.6) {
            return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.6, takeProfit: c.close + a * 3.2, confidence: 38, condition: 'Consolidation — ribbon compressed', reasons: ['Ribbon EMAs are interleaved inside 0.6×ATR.', 'No trend stack to trade; wait for expansion.'], metrics, trigger: 'Ordered bullish or bearish stack expanding beyond 0.6×ATR' });
          }
          const bias = lastNum(e21, i) > lastNum(e55, i) ? 'long' : 'short';
          return buildSetup({ action: 'WAIT', direction: bias, entry: c.close, stopLoss: bias === 'long' ? c.close - a * 1.6 : c.close + a * 1.6, takeProfit: bias === 'long' ? c.close + a * 3.2 : c.close - a * 3.2, confidence: 45, condition, reasons: ['Ribbon not fully aligned; trend direction is transitional.', 'Await full stack order before acting.'], metrics, trigger: 'Full EMA 8/13/21/34/55 stack alignment' });
        }
        return state === 'bull'
          ? longSetup(c.close, a, 1.6, 2, { action: 'WAIT', confidence: 52, condition, reasons: ['Bullish ribbon stack is already in force.', 'Entry trigger waits for a pullback into EMA13/21 that holds.'], metrics, trigger: 'Pullback close above EMA(13) or a new ribbon re-alignment' })
          : shortSetup(c.close, a, 1.6, 2, { action: 'WAIT', confidence: 52, condition, reasons: ['Bearish ribbon stack is already in force.', 'Entry trigger waits for a rally into EMA13/21 that fails.'], metrics, trigger: 'Rally close below EMA(13) or a new ribbon re-alignment' });
      },
    };
  },
};

// 4 ---------------------------------------------------------------------------
const adxTrendStrength: StrategyDefinition = {
  id: 'adx-trend-strength',
  number: 4,
  name: 'ADX Trend Strength',
  shortName: 'ADX Trend',
  category: 'Trend',
  description: 'Directional-movement system: trades only when ADX(14) is above 25 and rising while +DI/-DI spread confirms direction.',
  methodology: 'BUY when ADX>25 and rising over 3 bars with +DI>-DI and close above EMA(50). SELL mirrored. ADX<16 flags consolidation; ADX>45 flags overextension.',
  bestTimeframes: ['M30', 'H1', 'H4', 'D1'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const cl = closes(candles);
    const adxS = adx(candles, 14);
    const atrS = atr(candles, 14);
    const e50 = ema(cl, 50);
    const warmup = 55;

    const dirAt = (i: number): number => {
      const p = lastNum(adxS.plusDI, i, 0);
      const m = lastNum(adxS.minusDI, i, 0);
      return p > m ? 1 : -1;
    };
    const adxRising = (i: number): boolean => {
      const a0 = adxS.adx[i];
      const a3 = adxS.adx[i - 3];
      return a0 !== null && a3 !== null && a0 > a3;
    };

    return {
      warmup,
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up ADX(14), +DI/-DI, EMA(50) and ATR(14).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 0);
        const pdi = lastNum(adxS.plusDI, i, 0);
        const mdi = lastNum(adxS.minusDI, i, 0);
        const e50v = lastNum(e50, i, c.close);
        const dir = dirAt(i);
        const rising = adxRising(i);
        const metrics = [
          { label: 'ADX 14', value: adxv.toFixed(1) },
          { label: '+DI / -DI', value: `${pdi.toFixed(1)} / ${mdi.toFixed(1)}` },
          { label: 'ADX slope (3)', value: rising ? 'Rising' : 'Flat / falling' },
          { label: 'EMA 50 filter', value: c.close > e50v ? 'Price above' : 'Price below' },
        ];
        const confidence = 55 + Math.min(30, adxv * 0.7);
        const condition = adxv >= 45 ? 'Overextended trend' : conditionFromAdx(adxv);

        if (adxv >= 45) {
          const bias = dir > 0 ? 'long' : 'short';
          return buildSetup({ action: 'WAIT', direction: bias, entry: c.close, stopLoss: bias === 'long' ? c.close - a * 1.5 : c.close + a * 1.5, takeProfit: bias === 'long' ? c.close + a * 3.3 : c.close - a * 3.3, confidence: 45, condition, reasons: [`ADX at ${adxv.toFixed(1)} signals an overextended trend.`, 'Chasing here risks a mean-reversion snapback.'], metrics, trigger: 'ADX cools below 40 then turns higher again with DI direction intact' });
        }

        if (adxv < 16) {
          const bias = dir > 0 ? 'long' : 'short';
          return buildSetup({ action: 'CONSOLIDATION', direction: bias, entry: c.close, stopLoss: bias === 'long' ? c.close - a * 1.5 : c.close + a * 1.5, takeProfit: bias === 'long' ? c.close + a * 3.3 : c.close - a * 3.3, confidence: 32, condition: 'Consolidation / no directional trend', reasons: [`ADX at ${adxv.toFixed(1)} is below 16 — no directional trend.`, 'Directional movement indicators are not meaningful here.'], metrics, trigger: 'ADX above 25 with a rising slope and aligned DI spread' });
        }

        if (adxv > 25 && rising && dir > 0 && c.close > e50v) {
          return longSetup(c.close, a, 1.5, 2.2, { action: 'BUY', confidence, condition, reasons: [`ADX at ${adxv.toFixed(1)} is above 25 and rising.`, `+DI (${pdi.toFixed(1)}) leads -DI (${mdi.toFixed(1)}) with price above EMA(50).`, 'Stop 1.5×ATR, target 2.2R.'], metrics });
        }
        if (adxv > 25 && rising && dir < 0 && c.close < e50v) {
          return shortSetup(c.close, a, 1.5, 2.2, { action: 'SELL', confidence, condition, reasons: [`ADX at ${adxv.toFixed(1)} is above 25 and rising.`, `-DI (${mdi.toFixed(1)}) leads +DI (${pdi.toFixed(1)}) with price below EMA(50).`, 'Stop 1.5×ATR, target 2.2R.'], metrics });
        }

        const bias = dir > 0 ? 'long' : 'short';
        return buildSetup({
          action: 'WAIT',
          direction: bias,
          entry: c.close,
          stopLoss: bias === 'long' ? c.close - a * 1.5 : c.close + a * 1.5,
          takeProfit: bias === 'long' ? c.close + a * 3.3 : c.close - a * 3.3,
          confidence: 45,
          condition,
          reasons: [`ADX at ${adxv.toFixed(1)} is between 16 and 25 or not rising.`, 'Trend energy is insufficient for a high-probability entry.'],
          metrics,
          trigger: 'ADX above 25 and rising with price on the correct side of EMA(50)',
        });
      },
    };
  },
};

// 5 ---------------------------------------------------------------------------
const ichimokuCloud: StrategyDefinition = {
  id: 'ichimoku-cloud',
  number: 5,
  name: 'Ichimoku Cloud',
  shortName: 'Ichimoku',
  category: 'Trend',
  description: 'Multi-component Ichimoku system using Tenkan(9), Kijun(26), the displaced Kumo cloud and Chikou confirmation.',
  methodology: 'BUY when price breaks above the cloud with Tenkan>Kijun and Chikou above price 26 bars ago. SELL mirrored. Price inside the cloud is consolidation.',
  bestTimeframes: ['H1', 'H4', 'D1'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const n = candles.length;
    const hi = candles.map((c) => c.high);
    const lo = candles.map((c) => c.low);
    const cl = closes(candles);

    const midpoint = (period: number, i: number): number | null => {
      if (i < period - 1) return null;
      let hh = -Infinity;
      let ll = Infinity;
      for (let j = i - period + 1; j <= i; j += 1) {
        hh = Math.max(hh, hi[j]);
        ll = Math.min(ll, lo[j]);
      }
      return (hh + ll) / 2;
    };

    const tenkan: (number | null)[] = new Array(n).fill(null);
    const kijun: (number | null)[] = new Array(n).fill(null);
    const rawA: (number | null)[] = new Array(n).fill(null);
    const rawB: (number | null)[] = new Array(n).fill(null);
    for (let i = 0; i < n; i += 1) {
      tenkan[i] = midpoint(9, i);
      kijun[i] = midpoint(26, i);
      rawA[i] = tenkan[i] !== null && kijun[i] !== null ? ((tenkan[i] as number) + (kijun[i] as number)) / 2 : null;
      rawB[i] = midpoint(52, i);
    }
    // Kumo plotted at the bar where it is actually valid (displaced 26 bars forward).
    const cloudA: (number | null)[] = new Array(n).fill(null);
    const cloudB: (number | null)[] = new Array(n).fill(null);
    for (let i = 26; i < n; i += 1) {
      cloudA[i] = rawA[i - 26];
      cloudB[i] = rawB[i - 26];
    }

    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);
    const warmup = 80;

    const cloudBounds = (i: number): { top: number; bottom: number } | null => {
      const a = cloudA[i];
      const b = cloudB[i];
      if (a === null || b === null) return null;
      return { top: Math.max(a, b), bottom: Math.min(a, b) };
    };

    return {
      warmup,
      series: { Tenkan: tenkan, Kijun: kijun, 'Kumo A': cloudA, 'Kumo B': cloudB },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up Ichimoku components (Tenkan, Kijun, Kumo, Chikou).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 15);
        const tk = tenkan[i];
        const kj = kijun[i];
        const bounds = cloudBounds(i);
        const prevBounds = cloudBounds(i - 1);
        if (tk === null || kj === null || !bounds || !prevBounds) return noSetup('Ichimoku cloud not yet available.');
        const chikouRef = candles[i - 26].close;
        const metrics = [
          { label: 'Tenkan / Kijun', value: `${fmtNum(tk, 5)} / ${fmtNum(kj, 5)}` },
          { label: 'Cloud top / bottom', value: `${fmtNum(bounds.top, 5)} / ${fmtNum(bounds.bottom, 5)}` },
          { label: 'Price vs cloud', value: c.close > bounds.top ? 'Above' : c.close < bounds.bottom ? 'Below' : 'Inside' },
          { label: 'Chikou vs 26-bar ago', value: c.close > chikouRef ? 'Above' : 'Below' },
        ];
        const condition = conditionFromAdx(adxv);
        const above = c.close > bounds.top;
        const below = c.close < bounds.bottom;
        const confidence = 60 + Math.min(18, adxv * 0.5) + (c.close > chikouRef ? 6 : 0);

        if (above && tk > kj && c.close > chikouRef && (candles[i - 1].close <= prevBounds.top || crossedAbove(tenkan, kijun, i))) {
          return longSetup(c.close, a, 1.5, 2, { action: 'BUY', confidence, condition, reasons: ['Price broke above the Ichimoku cloud on this bar.', 'Tenkan above Kijun and Chikou above price 26 bars ago confirm bullish structure.', 'Stop 1.5×ATR below entry; target 2R.'], metrics });
        }
        if (below && tk < kj && c.close < chikouRef && (candles[i - 1].close >= prevBounds.bottom || crossedBelow(tenkan, kijun, i))) {
          return shortSetup(c.close, a, 1.5, 2, { action: 'SELL', confidence, condition, reasons: ['Price broke below the Ichimoku cloud on this bar.', 'Tenkan below Kijun and Chikou below price 26 bars ago confirm bearish structure.', 'Stop 1.5×ATR above entry; target 2R.'], metrics });
        }
        if (!above && !below) {
          return buildSetup({ action: 'CONSOLIDATION', direction: tk > kj ? 'long' : 'short', entry: c.close, stopLoss: tk > kj ? bounds.bottom - a * 0.5 : bounds.top + a * 0.5, takeProfit: tk > kj ? c.close + a * 3 : c.close - a * 3, confidence: 34, condition: 'Consolidation — price inside the Kumo', reasons: ['Price is trading inside the Ichimoku cloud.', 'Equilibrium zone: breakouts lack follow-through until the cloud clears.'], metrics, trigger: `Daily-style close ${tk > kj ? 'above' : 'below'} the cloud (${(tk > kj ? bounds.top : bounds.bottom).toFixed(5)}) with Tenkan alignment` });
        }
        if (above) {
          return longSetup(clamp(kj, bounds.bottom, c.close), a, 1.5, 2, { action: 'WAIT', confidence: 55, condition, reasons: ['Price is above the cloud with bullish structure intact.', 'Await a pullback toward Kijun/cloud top that holds.'], metrics, trigger: `Pullback that holds above the cloud top at ${bounds.top.toFixed(5)}` });
        }
        return shortSetup(clamp(kj, c.close, bounds.top), a, 1.5, 2, { action: 'WAIT', confidence: 55, condition, reasons: ['Price is below the cloud with bearish structure intact.', 'Await a rally into Kijun/cloud bottom that fails.'], metrics, trigger: `Rally that fails below the cloud bottom at ${bounds.bottom.toFixed(5)}` });
      },
    };
  },
};

// 6 ---------------------------------------------------------------------------
const parabolicSar: StrategyDefinition = {
  id: 'parabolic-sar',
  number: 6,
  name: 'Parabolic SAR Flip',
  shortName: 'PSAR Flip',
  category: 'Trend',
  description: 'Trailing-stop reversal model: acts on a fresh Parabolic SAR flip and monitors price compression toward the SAR for warnings.',
  methodology: 'SAR(0.02, 0.2) flipping below price = BUY; flipping above price = SELL. Stop sits just beyond the SAR dot, target 2.4R. Frequent flips + low ADX = consolidation.',
  bestTimeframes: ['M15', 'H1', 'H4'],
  riskProfile: 'Aggressive',
  prepare(candles) {
    const sarResult = psar(candles, 0.02, 0.2);
    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);
    const warmup = 25;

    const recentFlips = (i: number): number => {
      let count = 0;
      for (let j = Math.max(1, i - 19); j <= i; j += 1) {
        if (sarResult.trends[j] !== null && sarResult.trends[j - 1] !== null && sarResult.trends[j] !== sarResult.trends[j - 1]) count += 1;
      }
      return count;
    };

    return {
      warmup,
      series: { 'Parabolic SAR': sarResult.values },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up Parabolic SAR and ATR(14).');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 15);
        const trend = sarResult.trends[i];
        const prevTrend = sarResult.trends[i - 1];
        const sarVal = sarResult.values[i];
        if (trend === null || sarVal === null) return noSetup('Parabolic SAR not yet available.');
        const flipped = prevTrend !== null && trend !== prevTrend;
        const flips = recentFlips(i);
        const distanceToSar = Math.abs(c.close - sarVal) / (a || 1);
        const metrics = [
          { label: 'SAR value', value: fmtNum(sarVal, 5) },
          { label: 'SAR trend', value: trend > 0 ? 'Bullish (dot below price)' : 'Bearish (dot above price)' },
          { label: 'Price–SAR distance', value: `${distanceToSar.toFixed(2)}×ATR` },
          { label: 'Flips (last 20)', value: String(flips) },
        ];
        const confidence = 58 + Math.min(24, adxv * 0.6) + (flipped ? 8 : 0);
        const condition = adxv < 15 ? 'Choppy / consolidation' : conditionFromAdx(adxv);

        if (adxv < 15 && flips >= 3) {
          return buildSetup({ action: 'CONSOLIDATION', direction: trend > 0 ? 'long' : 'short', entry: c.close, stopLoss: trend > 0 ? sarVal - a * 0.2 : sarVal + a * 0.2, takeProfit: trend > 0 ? c.close + a * 2.4 : c.close - a * 2.4, confidence: 30, condition, reasons: [`SAR flipped ${flips} times in 20 bars with ADX at ${adxv.toFixed(1)}.`, 'Whipsaw conditions — reversal signals are unreliable.'], metrics, trigger: 'ADX above 20 with SAR holding its direction for 5+ bars' });
        }
        if (flipped && trend > 0) {
          return buildSetup({ action: 'BUY', direction: 'long', entry: c.close, stopLoss: Math.min(sarVal - a * 0.25, c.close - a * 0.6), takeProfit: c.close + Math.abs(c.close - Math.min(sarVal - a * 0.25, c.close - a * 0.6)) * 2.4, confidence, condition, reasons: ['Parabolic SAR flipped from above price to below price on this bar.', 'SAR now acts as a trailing bullish stop.', 'Target sized at 2.4R from the SAR stop.'], metrics });
        }
        if (flipped && trend < 0) {
          return buildSetup({ action: 'SELL', direction: 'short', entry: c.close, stopLoss: Math.max(sarVal + a * 0.25, c.close + a * 0.6), takeProfit: c.close - Math.abs(Math.max(sarVal + a * 0.25, c.close + a * 0.6) - c.close) * 2.4, confidence, condition, reasons: ['Parabolic SAR flipped from below price to above price on this bar.', 'SAR now acts as a trailing bearish stop.', 'Target sized at 2.4R from the SAR stop.'], metrics });
        }
        if (distanceToSar < 0.5) {
          return trend > 0
            ? buildSetup({ action: 'WAIT', direction: 'long', entry: c.close, stopLoss: sarVal - a * 0.25, takeProfit: c.close + a * 2.2, confidence: 45, condition, reasons: ['Price is within 0.5×ATR of the SAR dot — reversal risk is elevated.', 'Existing uptrend bias remains, but the margin of safety is thin.'], metrics, trigger: 'Price pushes away from SAR by more than 0.8×ATR or SAR flips' })
            : buildSetup({ action: 'WAIT', direction: 'short', entry: c.close, stopLoss: sarVal + a * 0.25, takeProfit: c.close - a * 2.2, confidence: 45, condition, reasons: ['Price is within 0.5×ATR of the SAR dot — reversal risk is elevated.', 'Existing downtrend bias remains, but the margin of safety is thin.'], metrics, trigger: 'Price pushes away from SAR by more than 0.8×ATR or SAR flips' });
        }
        return trend > 0
          ? longSetup(c.close, a, 1.4, 2.4, { action: 'WAIT', confidence: 50, condition, reasons: ['SAR remains below price (bullish trend intact).', 'No fresh flip on this bar; wait for a pullback or new flip.'], metrics, trigger: 'Pullback toward SAR that holds, or a fresh flip' })
          : shortSetup(c.close, a, 1.4, 2.4, { action: 'WAIT', confidence: 50, condition, reasons: ['SAR remains above price (bearish trend intact).', 'No fresh flip on this bar; wait for a rally or new flip.'], metrics, trigger: 'Rally toward SAR that fails, or a fresh flip' });
      },
    };
  },
};

// 7 ---------------------------------------------------------------------------
const multiTimeframeAlignment: StrategyDefinition = {
  id: 'multi-timeframe-alignment',
  number: 7,
  name: 'Multi-Timeframe Alignment',
  shortName: 'MTF Alignment',
  category: 'Trend',
  description: 'Requires the base trend and two progressively higher timeframe trends (built by aggregating bars) to point the same way.',
  methodology: 'Base: EMA20 vs EMA50 with price location. Higher-1: resampled ×4 candles, EMA10 vs EMA20. Higher-2: resampled ×16 candles, EMA5 vs EMA10. All three aligned = BUY/SELL; 2 of 3 = WAIT.',
  bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
  riskProfile: 'Balanced',
  prepare(candles) {
    const n = candles.length;
    const cl = closes(candles);
    const e20 = ema(cl, 20);
    const e50 = ema(cl, 50);
    const atrS = atr(candles, 14);
    const adxS = adx(candles, 14);

    const factor1 = 4;
    const factor2 = 16;
    const htf1Candles = resample(candles, factor1);
    const htf2Candles = resample(candles, factor2);
    const h1Cl = closes(htf1Candles);
    const h2Cl = closes(htf2Candles);
    const h1e10 = ema(h1Cl, 10);
    const h1e20 = ema(h1Cl, 20);
    const h2e5 = ema(h2Cl, 5);
    const h2e10 = ema(h2Cl, 10);

    // Map higher-timeframe trend onto the base index for charting and alignment.
    const h1TrendBase: (number | null)[] = new Array(n).fill(null);
    const h2TrendBase: (number | null)[] = new Array(n).fill(null);
    const h1e20Base: (number | null)[] = new Array(n).fill(null);
    for (let hi = 0; hi < htf1Candles.length; hi += 1) {
      const endBase = Math.min(n - 1, (hi + 1) * factor1 - 1);
      const v10 = h1e10[hi];
      const v20 = h1e20[hi];
      const trend = v10 !== null && v20 !== null ? (v10 > v20 ? 1 : -1) : null;
      h1e20Base[endBase] = v20;
      for (let b = hi * factor1; b <= endBase; b += 1) h1TrendBase[b] = trend;
    }
    for (let hi = 0; hi < htf2Candles.length; hi += 1) {
      const endBase = Math.min(n - 1, (hi + 1) * factor2 - 1);
      const v5 = h2e5[hi];
      const v10 = h2e10[hi];
      const trend = v5 !== null && v10 !== null ? (v5 > v10 ? 1 : -1) : null;
      for (let b = hi * factor2; b <= endBase; b += 1) h2TrendBase[b] = trend;
    }

    const warmup = Math.min(n - 1, factor2 * 12 + 5);

    const baseTrend = (i: number): number | null => {
      const v20 = e20[i];
      const v50 = e50[i];
      if (v20 === null || v50 === null) return null;
      if (v20 > v50 && candles[i].close >= v20) return 1;
      if (v20 < v50 && candles[i].close <= v20) return -1;
      return 0;
    };

    return {
      warmup,
      series: { 'EMA 20': e20, 'EMA 50': e50, 'HTF ×4 EMA 20': h1e20Base },
      evaluate(i) {
        if (i < warmup) return noSetup('Building higher-timeframe aggregates (×4 and ×16) for alignment.');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const adxv = lastNum(adxS.adx, i, 15);
        const t0 = baseTrend(i);
        const t1 = h1TrendBase[i];
        const t2 = h2TrendBase[i];
        if (t0 === null || t1 === null || t2 === null) return noSetup('Higher-timeframe trend is still warming up.');
        const score = t0 + t1 + t2;
        const metrics = [
          { label: 'Base (EMA 20/50)', value: t0 > 0 ? 'Bullish' : t0 < 0 ? 'Bearish' : 'Neutral' },
          { label: 'Higher ×4 (EMA 10/20)', value: t1 > 0 ? 'Bullish' : 'Bearish' },
          { label: 'Higher ×16 (EMA 5/10)', value: t2 > 0 ? 'Bullish' : 'Bearish' },
          { label: 'Alignment score', value: `${score} / 3` },
        ];
        const condition = Math.abs(score) === 3 ? conditionFromAdx(adxv) : 'Mixed timeframes';

        if (t0 === 1 && t1 === 1 && t2 === 1) {
          return longSetup(c.close, a, 1.5, 2, { action: 'BUY', confidence: 68 + Math.min(20, adxv * 0.4), condition, reasons: ['Base, ×4 and ×16 trends are all bullish.', 'Top-down alignment supports trend continuation entries.', 'Stop 1.5×ATR below entry; target 2R.'], metrics });
        }
        if (t0 === -1 && t1 === -1 && t2 === -1) {
          return shortSetup(c.close, a, 1.5, 2, { action: 'SELL', confidence: 68 + Math.min(20, adxv * 0.4), condition, reasons: ['Base, ×4 and ×16 trends are all bearish.', 'Top-down alignment supports trend continuation entries.', 'Stop 1.5×ATR above entry; target 2R.'], metrics });
        }
        if (score === 2) {
          return longSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 48, condition, reasons: ['Two of three timeframes are bullish.', 'One higher-timeframe trend is not yet aligned.'], metrics, trigger: 'All three timeframes turning bullish' });
        }
        if (score === -2) {
          return shortSetup(c.close, a, 1.5, 2, { action: 'WAIT', confidence: 48, condition, reasons: ['Two of three timeframes are bearish.', 'One higher-timeframe trend is not yet aligned.'], metrics, trigger: 'All three timeframes turning bearish' });
        }
        return buildSetup({ action: 'CONSOLIDATION', direction: score > 0 ? 'long' : score < 0 ? 'short' : 'neutral', entry: c.close, stopLoss: score >= 0 ? c.close - a * 1.5 : c.close + a * 1.5, takeProfit: score >= 0 ? c.close + a * 3 : c.close - a * 3, confidence: 32, condition: 'Conflicting timeframes — consolidation', reasons: ['Timeframe trends are mixed or neutral.', 'No clean top-down alignment to trade.'], metrics, trigger: 'At least two consecutive aligned closes across all three timeframe layers' });
      },
    };
  },
};

// 8 ---------------------------------------------------------------------------
const momentumRoc: StrategyDefinition = {
  id: 'momentum-roc',
  number: 8,
  name: 'Momentum Rate-of-Change',
  shortName: 'ROC Momentum',
  category: 'Trend',
  description: 'Pure momentum thrust model driven by 12-period Rate of Change relative to its own rolling volatility band.',
  methodology: 'Threshold = 0.9× RMS of ROC(12) over 50 bars. ROC above threshold and rising = BUY; below -threshold and falling = SELL. Small ROC = consolidation; extreme ROC = overextension.',
  bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
  riskProfile: 'Aggressive',
  prepare(candles) {
    const cl = closes(candles);
    const rocS = roc(cl, 12);
    const atrS = atr(candles, 14);
    const warmup = 65;

    const thresholdAt = (i: number): number => {
      const start = Math.max(12, i - 49);
      let sum = 0;
      let count = 0;
      for (let j = start; j <= i; j += 1) {
        const v = rocS[j];
        if (v !== null) {
          sum += v * v;
          count += 1;
        }
      }
      if (count < 10) return 0.05;
      const rms = Math.sqrt(sum / count);
      return Math.max(0.02, rms * 0.9);
    };

    return {
      warmup,
      series: { 'ROC 12 (%)': rocS },
      evaluate(i) {
        if (i < warmup) return noSetup('Warming up ROC(12) and its 50-bar volatility band.');
        const c = candles[i];
        const a = atrAt(atrS, i, c.close * 0.002);
        const r = rocS[i];
        const rPrev = rocS[i - 1];
        if (r === null || rPrev === null) return noSetup('ROC(12) unavailable.');
        const thr = thresholdAt(i);
        const ratio = Math.abs(r) / thr;
        const rising = r > rPrev;
        const metrics = [
          { label: 'ROC 12', value: pct(r) },
          { label: 'Adaptive threshold', value: `±${thr.toFixed(2)}%` },
          { label: 'Thrust ratio', value: `${ratio.toFixed(2)}×` },
          { label: 'Slope', value: rising ? 'Rising' : 'Falling' },
        ];

        if (Math.abs(r) <= 0.4 * thr) {
          return buildSetup({ action: 'CONSOLIDATION', direction: 'neutral', entry: c.close, stopLoss: c.close - a * 1.6, takeProfit: c.close + a * 3.2, confidence: 30, condition: 'Consolidation — momentum dormant', reasons: [`ROC at ${pct(r)} is inside the dormant 0.4× threshold band.`, 'No momentum thrust to trade.'], metrics, trigger: `ROC expanding beyond ±${thr.toFixed(2)}%` });
        }
        if (ratio > 2.6) {
          const bias = r > 0 ? 'long' : 'short';
          return buildSetup({ action: 'WAIT', direction: bias, entry: c.close, stopLoss: bias === 'long' ? c.close - a * 1.6 : c.close + a * 1.6, takeProfit: bias === 'long' ? c.close + a * 3.2 : c.close - a * 3.2, confidence: 45, condition: 'Momentum overextended', reasons: [`ROC is ${ratio.toFixed(2)}× its threshold — thrust is stretched.`, 'Entering late risks mean reversion.'], metrics, trigger: 'ROC cools below 2× threshold and resumes in the trend direction' });
        }
        if (r > thr && rising) {
          return longSetup(c.close, a, 1.6, 2.2, { action: 'BUY', confidence: 55 + Math.min(35, ratio * 13), condition: 'Bullish momentum thrust', reasons: [`ROC(12) at ${pct(r)} exceeds the adaptive threshold with a rising slope.`, 'Momentum is accelerating in the bullish direction.', 'Stop 1.6×ATR, target 2.2R.'], metrics });
        }
        if (r < -thr && !rising) {
          return shortSetup(c.close, a, 1.6, 2.2, { action: 'SELL', confidence: 55 + Math.min(35, ratio * 13), condition: 'Bearish momentum thrust', reasons: [`ROC(12) at ${pct(r)} is below the negative threshold with a falling slope.`, 'Momentum is accelerating in the bearish direction.', 'Stop 1.6×ATR, target 2.2R.'], metrics });
        }
        const bias = r > 0 ? 'long' : 'short';
        return buildSetup({ action: 'WAIT', direction: bias, entry: c.close, stopLoss: bias === 'long' ? c.close - a * 1.6 : c.close + a * 1.6, takeProfit: bias === 'long' ? c.close + a * 3.2 : c.close - a * 3.2, confidence: 44, condition: 'Momentum without thrust confirmation', reasons: ['ROC is non-trivial but has not confirmed a thrust with slope.', 'Wait for expansion above threshold in the trend direction.'], metrics, trigger: 'ROC above +threshold and rising (long) or below -threshold and falling (short)' });
      },
    };
  },
};

export const TREND_STRATEGIES: StrategyDefinition[] = [
  emaCrossover,
  goldenDeathCross,
  maRibbon,
  adxTrendStrength,
  ichimokuCloud,
  parabolicSar,
  multiTimeframeAlignment,
  momentumRoc,
];
