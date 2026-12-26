// BREAKOUT strategy group — 7 independent engines.
// Each strategy performs its own range/session calculation and rule evaluation.

import type { Candle, MaybeNum, PreparedStrategy, StrategyDefinition, StrategySetup } from '../types';
import { atr, bollinger, closes, donchian, ema, keltner, percentileRankInWindow } from '../indicators';
import { atrAt, buildSetup, clamp, detectZones, fmtNum, longSetup, noSetup, shortSetup } from './helpers';

const DAY_MS = 86_400_000;

function utcHourOfDay(timeMs: number): number {
  const d = new Date(timeMs);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}

/** Bar spacing of a candle series in minutes (median of first differences). */
function barMinutes(candles: Candle[]): number {
  if (candles.length < 3) return 0;
  const a = candles[candles.length - 2].time - candles[candles.length - 3].time;
  const b = candles[candles.length - 3].time - candles[candles.length - 4];
  return Math.round(Math.min(a, b) / 60000);
}

interface SessionRange {
  high: number;
  low: number;
  bars: number;
}

/** Aggregates the high/low of the [startHour, endHour) UTC window for each UTC day. */
function computeSessionRanges(candles: Candle[], startHour: number, endHour: number): Map<number, SessionRange> {
  const map = new Map<number, SessionRange>();
  for (const c of candles) {
    const h = utcHourOfDay(c.time);
    if (h < startHour || h >= endHour) continue;
    const key = Math.floor(c.time / DAY_MS);
    const cur = map.get(key);
    if (cur) {
      cur.high = Math.max(cur.high, c.high);
      cur.low = Math.min(cur.low, c.low);
      cur.bars += 1;
    } else {
      map.set(key, { high: c.high, low: c.low, bars: 1 });
    }
  }
  return map;
}

// ===========================================================================
// 17. Support & Resistance Zone Breakout
// ===========================================================================
const srZoneBreakout: StrategyDefinition = {
  id: 'sr-zone-breakout',
  number: 17,
  name: 'Support & Resistance Zone Breakout',
  shortName: 'S/R Zone Breakout',
  category: 'Breakout',
  description:
    'Identifies swing pivot support and resistance zones, then signals when price closes convincingly beyond the nearest zone with momentum confirmation.',
  methodology:
    'Pivot clusters (3-bar left / 3-bar right) are grouped by ATR tolerance into support and resistance zones. A BUY requires a candle close above the nearest resistance zone by at least 0.15×ATR while the candle closes in the upper half of its range. A SELL requires the mirror condition below the nearest support zone. Price compressing inside a zone or slicing through without momentum registration returns WAIT or CONSOLIDATION.',
  bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
  riskProfile: 'Balanced',
  prepare(candles: Candle[]): PreparedStrategy {
    const n = candles.length;
    const a = atr(candles, 14);
    const e20 = ema(closes(candles), 20);
    const zones = detectZones(candles, 120);

    return {
      warmup: Math.min(40, Math.max(0, n - 1)),
      series: { atr: a, ema20: e20 },
      evaluate(i: number): StrategySetup {
        if (i < 30) return noSetup('Not enough closed candles to build reliable S/R zones.');
        const c = candles[i];
        const av = atrAt(a, i);
        const metrics = [
          { label: 'ATR(14)', value: fmtNum(av, 5) },
          { label: 'EMA(20)', value: fmtNum(e20[i], 5) },
          { label: 'Zones tracked', value: String(zones.length) },
        ];

        if (zones.length === 0) {
          return noSetup('No swing pivot clusters found in the recent window.', metrics, 'Structure unavailable');
        }

        // Nearest support below the prior close and nearest resistance above it.
        const prevClose = candles[Math.max(0, i - 1)].close;
        const supports = zones.filter((z) => z.high < prevClose);
        const resistances = zones.filter((z) => z.low > prevClose);
        const support = supports.length ? supports.reduce((b, z) => (z.high > b.high ? z : b)) : null;
        const resistance = resistances.length ? resistances.reduce((b, z) => (z.low < b.low ? z : b)) : null;

        const rangePos = c.high - c.low > 0 ? (c.close - c.low) / (c.high - c.low) : 0.5;
        const body = Math.abs(c.close - c.open);
        const atrMove = av > 0 ? Math.abs(c.close - c.open) / av : 0;

        if (resistance) {
          const zoneTop = resistance.high;
          const breakMargin = av * 0.15;
          if (c.close > zoneTop + breakMargin && rangePos >= 0.55 && c.close > c.open) {
            const entry = c.close;
            const sl = Math.min(resistance.low - av * 0.25, entry - av * 0.9);
            const risk = entry - sl;
            return buildSetup({
              action: 'BUY',
              direction: 'long',
              entry,
              stopLoss: sl,
              takeProfit: entry + risk * 2,
              confidence: clamp(58 + Math.min(22, atrMove * 30) + (e20[i] !== null && c.close > (e20[i] as number) ? 8 : 0), 0, 94),
              condition: 'Resistance zone broken upward',
              reasons: [
                `Candle closed ${fmtNum(c.close - zoneTop, 5)} above the resistance zone top (${fmtNum(zoneTop, 5)}).`,
                `Close in the upper ${Math.round(rangePos * 100)}% of the bar range confirms buying pressure.`,
                'Stop placed below the broken zone, target at 2R.',
              ],
              metrics,
              trigger: 'A retest of the broken zone that holds above it strengthens the setup',
            });
          }
          if (c.high >= resistance.low && c.close <= zoneTop && c.close > resistance.low - av * 0.1) {
            return buildSetup({
              action: 'WAIT',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.4,
              takeProfit: c.close + av * 2.8,
              confidence: 48,
              condition: 'Price testing resistance zone',
              reasons: [
                `Price is inside the resistance zone ${fmtNum(resistance.low, 5)}–${fmtNum(zoneTop, 5)}.`,
                'No confirmed close beyond the zone yet.',
              ],
              metrics,
              trigger: `A candle close above ${fmtNum(zoneTop, 5)} with a strong body`,
            });
          }
        }

        if (support) {
          const zoneBottom = support.low;
          const breakMargin = av * 0.15;
          if (c.close < zoneBottom - breakMargin && rangePos <= 0.45 && c.close < c.open) {
            const entry = c.close;
            const sl = Math.max(support.high + av * 0.25, entry + av * 0.9);
            const risk = sl - entry;
            return buildSetup({
              action: 'SELL',
              direction: 'short',
              entry,
              stopLoss: sl,
              takeProfit: entry - risk * 2,
              confidence: clamp(58 + Math.min(22, atrMove * 30) + (e20[i] !== null && c.close < (e20[i] as number) ? 8 : 0), 0, 94),
              condition: 'Support zone broken downward',
              reasons: [
                `Candle closed ${fmtNum(zoneBottom - c.close, 5)} below the support zone bottom (${fmtNum(zoneBottom, 5)}).`,
                `Close in the lower ${Math.round((1 - rangePos) * 100)}% of the bar range confirms selling pressure.`,
                'Stop placed above the broken zone, target at 2R.',
              ],
              metrics,
              trigger: 'A retest of the broken zone that caps price below it strengthens the setup',
            });
          }
          if (c.low <= support.high && c.close >= zoneBottom && c.close < support.high + av * 0.1) {
            return buildSetup({
              action: 'WAIT',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close + av * 1.4,
              takeProfit: c.close - av * 2.8,
              confidence: 46,
              condition: 'Price testing support zone',
              reasons: [
                `Price is inside the support zone ${fmtNum(zoneBottom, 5)}–${fmtNum(support.high, 5)}.`,
                'No confirmed close below the zone yet.',
              ],
              metrics,
              trigger: `A candle close below ${fmtNum(zoneBottom, 5)} with a strong body`,
            });
          }
        }

        const recent = candles.slice(Math.max(0, i - 20), i + 1);
        const span = Math.max(...recent.map((x) => x.high)) - Math.min(...recent.map((x) => x.low));
        if (span < av * 1.1) {
          return buildSetup({
            action: 'CONSOLIDATION',
            direction: 'neutral',
            entry: c.close,
            stopLoss: c.close - av * 1.2,
            takeProfit: c.close + av * 2.4,
            confidence: 34,
            condition: 'Range compression between zones',
            reasons: [`20-bar span is only ${(span / av).toFixed(2)}×ATR — coiled between support and resistance.`, 'No zone has been decisively broken.'],
            metrics,
            trigger: 'Expansion beyond the nearest zone boundary',
          });
        }

        const bias = c.close > (e20[i] ?? c.close) ? 'long' : 'short';
        return buildSetup({
          action: 'WAIT',
          direction: bias,
          entry: c.close,
          stopLoss: bias === 'long' ? c.close - av * 1.4 : c.close + av * 1.4,
          takeProfit: bias === 'long' ? c.close + av * 2.8 : c.close - av * 2.8,
          confidence: 42,
          condition: 'Inside the range — no zone break',
          reasons: ['Price sits between established zones without a breakout close.'],
          metrics,
          trigger: resistance
            ? `Close above resistance at ${fmtNum(resistance.high, 5)} (long) or below support at ${fmtNum(support ? support.low : c.close, 5)} (short)`
            : 'Formation of a new pivot zone',
        });
      },
    };
  },
};

// ===========================================================================
// Session breakout factory (18, 19, 20)
// ===========================================================================
interface SessionSpec {
  label: string;
  rangeStart: number;
  rangeEnd: number;
  tradeStart: number;
  tradeEnd: number;
}

function makeSessionBreakout(
  def: Omit<StrategyDefinition, 'prepare'>,
  spec: SessionSpec
): StrategyDefinition {
  return {
    ...def,
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const ranges = computeSessionRanges(candles, spec.rangeStart, spec.rangeEnd);
      const stepMin = barMinutes(candles);

      return {
        warmup: Math.min(6, Math.max(0, n - 1)),
        series: { atr: a },
        evaluate(i: number): StrategySetup {
          const c = candles[i];
          const av = atrAt(a, i);

          if (stepMin >= 1440) {
            return noSetup(
              `${spec.label} is a session strategy and needs intraday candles; the selected timeframe is daily or weekly.`,
              [{ label: 'Bar spacing', value: `${stepMin} min` }],
              'Session logic not applicable to this timeframe'
            );
          }

          const hour = utcHourOfDay(c.time);
          const dayKey = Math.floor(c.time / DAY_MS);
          const range = ranges.get(dayKey);

          if (hour < spec.tradeStart) {
            return buildSetup({
              action: 'WAIT',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.3,
              takeProfit: c.close + av * 2.6,
              confidence: 36,
              condition: `${spec.label} — awaiting session`,
              reasons: [
                `Current UTC hour is ${hour.toFixed(1)}; the ${spec.label} window opens at ${spec.tradeStart}:00 UTC.`,
                'Session range is still forming.',
              ],
              metrics: [{ label: 'ATR(14)', value: fmtNum(av, 5) }],
              trigger: `Range completion at ${spec.rangeEnd}:00 UTC, then a break of the range high/low`,
            });
          }

          if (hour >= spec.tradeEnd) {
            return buildSetup({
              action: 'WAIT',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.3,
              takeProfit: c.close + av * 2.6,
              confidence: 32,
              condition: `${spec.label} window closed`,
              reasons: [
                `Current UTC hour is ${hour.toFixed(1)}; the ${spec.label} breakout window (${spec.tradeStart}:00–${spec.tradeEnd}:00 UTC) has ended.`,
                'No trade is considered outside the session window.',
              ],
              metrics: [{ label: 'ATR(14)', value: fmtNum(av, 5) }],
              trigger: `Next session range forming at ${spec.rangeStart}:00 UTC`,
            });
          }

          if (!range || range.bars < 1) {
            return noSetup(
              `No ${spec.label} range candles (${spec.rangeStart}:00–${spec.rangeEnd}:00 UTC) exist in the loaded demo data for this UTC day.`,
              [{ label: 'ATR(14)', value: fmtNum(av, 5) }],
              'Session range unavailable in demo data'
            );
          }

          const width = range.high - range.low;
          const metrics = [
            { label: 'Range high', value: fmtNum(range.high, 5) },
            { label: 'Range low', value: fmtNum(range.low, 5) },
            { label: 'Range width', value: `${(width / av).toFixed(2)}×ATR` },
            { label: 'Range bars', value: String(range.bars) },
          ];

          if (width < av * 0.25) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: range.low - av * 0.3,
              takeProfit: range.high + av * 0.6,
              confidence: 36,
              condition: `${spec.label} — compressed range`,
              reasons: ['Session range is unusually tight (< 0.25×ATR).', 'Breakouts from ultra-tight ranges can whipsaw; wait for clean expansion.'],
              metrics,
              trigger: `Decisive close outside ${fmtNum(range.low, 5)}–${fmtNum(range.high, 5)}`,
            });
          }

          if (c.close > range.high) {
            const entry = c.close;
            const sl = range.low - av * 0.25;
            const risk = entry - sl;
            const rr = risk > 0 ? Math.min(2.6, Math.max(1.5, width / risk + 0.5)) : 2;
            return buildSetup({
              action: 'BUY',
              direction: 'long',
              entry,
              stopLoss: sl,
              takeProfit: entry + risk * rr,
              confidence: clamp(60 + Math.min(20, (entry - range.high) / Math.max(av, 1e-9) * 35), 0, 90),
              condition: `${spec.label} breakout — upside`,
              reasons: [
                `Close ${fmtNum(c.close, 5)} is above the session range high ${fmtNum(range.high, 5)}.`,
                `Stop below the range low ${fmtNum(range.low, 5)}; target at ${rr.toFixed(1)}R.`,
              ],
              metrics,
              trigger: 'A close back inside the range would invalidate the breakout',
            });
          }

          if (c.close < range.low) {
            const entry = c.close;
            const sl = range.high + av * 0.25;
            const risk = sl - entry;
            const rr = risk > 0 ? Math.min(2.6, Math.max(1.5, width / risk + 0.5)) : 2;
            return buildSetup({
              action: 'SELL',
              direction: 'short',
              entry,
              stopLoss: sl,
              takeProfit: entry - risk * rr,
              confidence: clamp(60 + Math.min(20, (range.low - entry) / Math.max(av, 1e-9) * 35), 0, 90),
              condition: `${spec.label} breakout — downside`,
              reasons: [
                `Close ${fmtNum(c.close, 5)} is below the session range low ${fmtNum(range.low, 5)}.`,
                `Stop above the range high ${fmtNum(range.high, 5)}; target at ${rr.toFixed(1)}R.`,
              ],
              metrics,
              trigger: 'A close back inside the range would invalidate the breakout',
            });
          }

          const toHigh = (range.high - c.close) / Math.max(av, 1e-9);
          const toLow = (c.close - range.low) / Math.max(av, 1e-9);
          const bias = toHigh < toLow ? 'long' : 'short';
          return buildSetup({
            action: 'WAIT',
            direction: bias,
            entry: c.close,
            stopLoss: bias === 'long' ? range.low - av * 0.25 : range.high + av * 0.25,
            takeProfit: bias === 'long' ? range.high + width * 0.8 : range.low - width * 0.8,
            confidence: 46,
            condition: `${spec.label} — inside the range`,
            reasons: ['Price remains inside the session range; no breakout close yet.'],
            metrics,
            trigger: `Close above ${fmtNum(range.high, 5)} for BUY or below ${fmtNum(range.low, 5)} for SELL`,
          });
        },
      };
    },
  };
}

const londonBreakout = makeSessionBreakout(
  {
    id: 'london-breakout',
    number: 18,
    name: 'London Session Breakout',
    shortName: 'London Breakout',
    category: 'Breakout',
    description:
      'Uses the first three hours of the London session (07:00–10:00 UTC) to define an opening range and trades a confirmed close beyond that range during the London session.',
    methodology:
      'The 07:00–10:00 UTC high/low form the range. Between 10:00 and 16:00 UTC, a close above the high is BUY and below the low is SELL, with stop beyond the opposite range boundary. Ranges narrower than 0.25×ATR are flagged as CONSOLIDATION to avoid whipsaw breakouts. Outside the session window the engine returns WAIT.',
    bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
    riskProfile: 'Balanced',
  },
  { label: 'London session', rangeStart: 7, rangeEnd: 10, tradeStart: 10, tradeEnd: 16 }
);

const asianRangeBreakout = makeSessionBreakout(
  {
    id: 'asian-range-breakout',
    number: 19,
    name: 'Asian Range Breakout',
    shortName: 'Asian Range Breakout',
    category: 'Breakout',
    description:
      'Measures the Asian session consolidation (00:00–06:00 UTC) and trades a confirmed close beyond that range during the London morning (07:00–12:00 UTC).',
    methodology:
      'The 00:00–06:00 UTC high/low form the Asian range. Between 07:00 and 12:00 UTC, a close above the range high triggers BUY and below the range low triggers SELL, with stop on the other side of the range. Tight ranges (<0.25×ATR) are reported as CONSOLIDATION. Outside the window the result is WAIT.',
    bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
    riskProfile: 'Balanced',
  },
  { label: 'Asian range', rangeStart: 0, rangeEnd: 6, tradeStart: 7, tradeEnd: 12 }
);

const nySessionBreakout = makeSessionBreakout(
  {
    id: 'ny-session-breakout',
    number: 20,
    name: 'New York Session Breakout',
    shortName: 'NY Session Breakout',
    category: 'Breakout',
    description:
      'Defines a range from the first two hours of the New York session (12:00–14:00 UTC) and trades a confirmed break between 14:00 and 20:00 UTC.',
    methodology:
      'The 12:00–14:00 UTC high/low form the NY opening range. Between 14:00 and 20:00 UTC, a close above the high is BUY and below the low is SELL, with stop beyond the opposite boundary. Ultra-tight ranges become CONSOLIDATION; times outside the window yield WAIT.',
    bestTimeframes: ['M5', 'M15', 'M30', 'H1'],
    riskProfile: 'Aggressive',
  },
  { label: 'New York session', rangeStart: 12, rangeEnd: 14, tradeStart: 14, tradeEnd: 20 }
);

// ===========================================================================
// 17-1. Opening Range Breakout (first 30 minutes of the UTC day)
// ===========================================================================
const orb30m: StrategyDefinition = {
  id: 'opening-range-breakout',
  number: 21,
  name: 'Opening Range Breakout (30m)',
  shortName: '30m ORB',
  category: 'Breakout',
  description:
    'Uses the first 30 minutes of the UTC trading day as the opening range and trades a confirmed breakout during the first three hours after the range closes.',
  methodology:
    'Candles from 00:00–00:30 UTC on the current UTC day define the opening range. Between 00:30 and 03:30 UTC, a close above the range high is BUY and below the range low is SELL. The strategy requires intraday candles (M1–M15): on H1 and above, the 30-minute opening range cannot be reconstructed, so the engine reports NO SETUP instead of guessing.',
    bestTimeframes: ['M1', 'M5', 'M15'],
    riskProfile: 'Aggressive',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const stepMin = barMinutes(candles);
      const ranges = computeSessionRanges(candles, 0, 0.5);

      return {
        warmup: Math.min(4, Math.max(0, n - 1)),
        series: { atr: a },
        evaluate(i: number): StrategySetup {
          const c = candles[i];
          const av = atrAt(a, i);

          if (stepMin > 15) {
            return noSetup(
              `Opening Range Breakout needs candles of 15 minutes or smaller to resolve a 30-minute opening range; this series has ${stepMin}-minute bars.`,
              [{ label: 'Bar spacing', value: `${stepMin} min` }],
              'Timeframe too high for 30m ORB'
            );
          }

          const hour = utcHourOfDay(c.time);
          const range = ranges.get(Math.floor(c.time / DAY_MS));
          const metrics = [{ label: 'ATR(14)', value: fmtNum(av, 5) }, { label: 'Bar spacing', value: `${stepMin} min` }];

          if (hour < 0.5 || (hour >= 0 && hour < 0.5)) {
            return buildSetup({
              action: 'WAIT',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.2,
              takeProfit: c.close + av * 2.4,
              confidence: 34,
              condition: 'Opening range forming',
              reasons: ['The first 30 minutes of the UTC day are still printing.'],
              metrics,
              trigger: 'Range completion at 00:30 UTC, then a break of its high/low',
            });
          }

          if (hour >= 3.5) {
            return buildSetup({
              action: 'WAIT',
              direction: 'neutral',
              entry: c.close,
              stopLoss: c.close - av * 1.2,
              takeProfit: c.close + av * 2.4,
              confidence: 30,
              condition: 'ORB trading window closed',
              reasons: [`UTC hour ${hour.toFixed(1)} is outside the 00:30–03:30 ORB window.`],
              metrics,
              trigger: 'Next UTC day opening range',
            });
          }

          if (!range || range.bars < 1) {
            return noSetup('No candles found inside the 00:00–00:30 UTC opening window for this day in the loaded demo data.', metrics, 'Opening range unavailable');
          }

          const width = range.high - range.low;
          const rMetrics = [...metrics, { label: 'OR high', value: fmtNum(range.high, 5) }, { label: 'OR low', value: fmtNum(range.low, 5) }];

          if (width > 0 && c.close > range.high) {
            const entry = c.close;
            const sl = range.low;
            const risk = Math.max(entry - sl, av * 0.4);
            return buildSetup({
              action: 'BUY',
              direction: 'long',
              entry,
              stopLoss: sl,
              takeProfit: entry + risk * 1.8,
              confidence: clamp(56 + Math.min(24, ((entry - range.high) / Math.max(av, 1e-9)) * 40), 0, 90),
              condition: 'Opening range breakout — long',
              reasons: [`Close ${fmtNum(c.close, 5)} took out the 30-minute opening range high ${fmtNum(range.high, 5)}.`, 'Stop at the opening range low; target at 1.8R.'],
              metrics: rMetrics,
            });
          }
          if (width > 0 && c.close < range.low) {
            const entry = c.close;
            const sl = range.high;
            const risk = Math.max(sl - entry, av * 0.4);
            return buildSetup({
              action: 'SELL',
              direction: 'short',
              entry,
              stopLoss: sl,
              takeProfit: entry - risk * 1.8,
              confidence: clamp(56 + Math.min(24, ((range.low - entry) / Math.max(av, 1e-9)) * 40), 0, 90),
              condition: 'Opening range breakout — short',
              reasons: [`Close ${fmtNum(c.close, 5)} broke the 30-minute opening range low ${fmtNum(range.low, 5)}.`, 'Stop at the opening range high; target at 1.8R.'],
              metrics: rMetrics,
            });
          }
          return buildSetup({
            action: 'WAIT',
            direction: 'neutral',
            entry: c.close,
            stopLoss: range.low - av * 0.2,
            takeProfit: range.high + width * 0.9,
            confidence: 42,
            condition: 'Opening range intact',
            reasons: ['Price is still inside the opening range.'],
            metrics: rMetrics,
            trigger: `Close above ${fmtNum(range.high, 5)} or below ${fmtNum(range.low, 5)}`,
          });
        },
      };
    },
  },
};

// ===========================================================================
// 22. Volatility Squeeze Breakout
// ===========================================================================
const volatilitySqueeze: StrategyDefinition = {
  id: 'volatility-squeeze',
  number: 22,
  name: 'Volatility Squeeze Breakout',
  shortName: 'Squeeze Breakout',
  category: 'Breakout',
  description:
    'Detects Bollinger Band compression (bandwidth in the lowest fifth of its recent range) and trades the expansion once price closes outside the Keltner Channel.',
  methodology:
    'Bollinger(20, 2) bandwidth is ranked against the prior 100 bars. A rank below 20 marks a squeeze — reported as CONSOLIDATION. When the squeeze releases and the close breaks outside the Keltner(20, 1.5×ATR) channel in the direction of the break, a BUY or SELL is issued with an ATR stop. Inside the channel without a squeeze release returns WAIT.',
    bestTimeframes: ['M15', 'M30', 'H1', 'H4'],
    riskProfile: 'Balanced',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const bb = bollinger(closes(candles), 20, 2);
      const kc = keltner(candles, 20, 1.5);
      const bwRank: MaybeNum[] = bb.bandwidth.map((_, i) => percentileRankInWindow(bb.bandwidth, i, 100));

      return {
        warmup: Math.min(60, Math.max(0, n - 1)),
        series: { atr: a, bbUpper: bb.upper, bbLower: bb.lower, kcUpper: kc.upper, kcLower: kc.lower },
        evaluate(i: number): StrategySetup {
          if (i < 55) return noSetup('Bollinger bandwidth percentile needs ~60 bars to stabilise.');
          const c = candles[i];
          const av = atrAt(a, i);
          const rank = bwRank[i];
          const prevRank = bwRank[i - 1];
          const metrics = [
            { label: 'Bandwidth rank', value: rank === null ? '—' : `${rank.toFixed(0)}%` },
            { label: 'BB upper', value: fmtNum(bb.upper[i], 5) },
            { label: 'BB lower', value: fmtNum(bb.lower[i], 5) },
            { label: 'ATR(14)', value: fmtNum(av, 5) },
          ];
          if (rank === null) return noSetup('Bandwidth rank unavailable for this bar.', metrics);

          const kcU = kc.upper[i];
          const kcL = kc.lower[i];
          if (kcU === null || kcL === null) return noSetup('Keltner channel not yet warmed up.', metrics);

          if (rank < 20) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: kcL,
              takeProfit: kcU,
              confidence: 38,
              condition: 'Volatility squeeze active',
              reasons: [
                `Bollinger bandwidth sits in the ${rank.toFixed(0)}th percentile of the last 100 bars.`,
                'Energy is coiling; breakout direction is not yet known.',
              ],
              metrics,
              trigger: `Squeeze release with a close outside ${fmtNum(kcU, 5)} (long) or ${fmtNum(kcL, 5)} (short)`,
            });
          }

          const releasing = prevRank !== null && prevRank < 20;
          if (c.close > kcU && c.close > c.open) {
            const entry = c.close;
            return longSetup(entry, av, 1.4, 2.4, {
              action: 'BUY',
              confidence: releasing ? 78 : 66,
              condition: releasing ? 'Squeeze release — upside breakout' : 'Upper channel breakout',
              reasons: [
                `Close ${fmtNum(c.close, 5)} is above the Keltner upper band ${fmtNum(kcU, 5)}.`,
                releasing ? 'The breakout directly follows a low-bandwidth squeeze.' : `Bandwidth rank ${rank.toFixed(0)}% shows expansion in progress.`,
                'Stop 1.4×ATR; target 2.4R.',
              ],
              metrics,
            });
          }
          if (c.close < kcL && c.close < c.open) {
            return shortSetup(c.close, av, 1.4, 2.4, {
              action: 'SELL',
              confidence: releasing ? 78 : 66,
              condition: releasing ? 'Squeeze release — downside breakout' : 'Lower channel breakout',
              reasons: [
                `Close ${fmtNum(c.close, 5)} is below the Keltner lower band ${fmtNum(kcL, 5)}.`,
                releasing ? 'The breakdown directly follows a low-bandwidth squeeze.' : `Bandwidth rank ${rank.toFixed(0)}% shows expansion in progress.`,
                'Stop 1.4×ATR; target 2.4R.',
              ],
              metrics,
            });
          }
          return buildSetup({
            action: 'WAIT',
            direction: 'neutral',
            entry: c.close,
            stopLoss: kcL,
            takeProfit: kcU,
            confidence: 45,
            condition: 'Expanding but no channel break',
            reasons: ['Bandwidth is no longer squeezed, but price remains inside the Keltner channel.'],
            metrics,
            trigger: `Close outside ${fmtNum(kcU, 5)}–${fmtNum(kcL, 5)}`,
          });
        },
      };
    },
  };

// ===========================================================================
// 23. Donchian Channel Breakout
// ===========================================================================
const donchianBreakout: StrategyDefinition = {
  id: 'donchian-breakout',
  number: 23,
  name: 'Donchian Channel Breakout',
  shortName: 'Donchian Breakout',
  category: 'Breakout',
  description:
    'Trades fresh closes outside the prior 20-bar Donchian channel — the classic turtle-style breakout with a channel-midpoint stop alternative.',
  methodology:
    'The Donchian(20) channel uses the highest high and lowest low of the 20 bars before the current one. A fresh close above the upper band is BUY; below the lower band is SELL. A stop-loss of 1.2×ATR and target of 2.4R are used. When the channel width is under 1.5×ATR the market is CONSOLIDATION; otherwise inside-channel readings return WAIT with the mean-reversion bias.',
    bestTimeframes: ['M30', 'H1', 'H4', 'D1'],
    riskProfile: 'Balanced',
    prepare(candles: Candle[]): PreparedStrategy {
      const n = candles.length;
      const a = atr(candles, 14);
      const ch = donchian(candles, 20);

      return {
        warmup: Math.min(25, Math.max(0, n - 1)),
        series: { atr: a, donchianUpper: ch.upper, donchianMiddle: ch.middle, donchianLower: ch.lower },
        evaluate(i: number): StrategySetup {
          if (i < 22) return noSetup('Need at least 22 closed bars for the 20-bar Donchian channel.');
          const c = candles[i];
          const av = atrAt(a, i);
          const up = ch.upper[i];
          const lo = ch.lower[i];
          const mid = ch.middle[i];
          if (up === null || lo === null || mid === null) return noSetup('Donchian channel not yet warmed up.');
          const width = up - lo;
          const metrics = [
            { label: 'Channel high', value: fmtNum(up, 5) },
            { label: 'Channel low', value: fmtNum(lo, 5) },
            { label: 'Channel width', value: `${(width / av).toFixed(2)}×ATR` },
            { label: 'ATR(14)', value: fmtNum(av, 5) },
          ];

          if (width < av * 1.5) {
            return buildSetup({
              action: 'CONSOLIDATION',
              direction: 'neutral',
              entry: c.close,
              stopLoss: mid - av,
              takeProfit: mid + av,
              confidence: 36,
              condition: 'Narrow Donchian channel',
              reasons: [`Channel width is only ${(width / av).toFixed(2)}×ATR.`, 'Breakouts from narrow channels have higher false-break risk.'],
              metrics,
              trigger: 'Channel width expanding above 1.5×ATR with a close outside the band',
            });
          }

          const prevClose = candles[i - 1].close;
          const prevUp = ch.upper[i - 1];
          const prevLo = ch.lower[i - 1];
          const freshUp = prevUp === null || prevClose <= prevUp;

          if (c.close > up && freshUp) {
            return longSetup(c.close, av, 1.2, 2.4, {
              action: 'BUY',
              confidence: clamp(58 + Math.min(25, ((c.close - up) / Math.max(av, 1e-9)) * 50), 0, 92),
              condition: 'Fresh Donchian upper breakout',
              reasons: [`Close ${fmtNum(c.close, 5)} exceeds the prior 20-bar high ${fmtNum(up, 5)}.`, 'Stop 1.2×ATR; target 2.4R.'],
              metrics,
            });
          }
          if (c.close < lo && (prevLo === null || prevClose >= prevLo)) {
            return shortSetup(c.close, av, 1.2, 2.4, {
              action: 'SELL',
              confidence: clamp(58 + Math.min(25, ((lo - c.close) / Math.max(av, 1e-9)) * 50), 0, 92),
              condition: 'Fresh Donchian lower breakout',
              reasons: [`Close ${fmtNum(c.close, 5)} breaks the prior 20-bar low ${fmtNum(lo, 5)}.`, 'Stop 1.2×ATR; target 2.4R.'],
              metrics,
            });
          }

          if (c.close > up) {
            return buildSetup({
              action: 'WAIT',
              direction: 'long',
              entry: c.close,
              stopLoss: mid,
              takeProfit: c.close + (c.close - mid),
              confidence: 45,
              condition: 'Already extended above channel',
              reasons: ['Price is above the channel but the breakout close is not fresh — the move is already underway.'],
              metrics,
              trigger: 'A pullback toward the channel high or midpoint for a fresh entry',
            });
          }
          if (c.close < lo) {
            return buildSetup({
              action: 'WAIT',
              direction: 'short',
              entry: c.close,
              stopLoss: mid,
              takeProfit: c.close - (mid - c.close),
              confidence: 45,
              condition: 'Already extended below channel',
              reasons: ['Price is below the channel but the breakdown close is not fresh.'],
              metrics,
              trigger: 'A pullback toward the channel low or midpoint for a fresh entry',
            });
          }
          const bias = c.close >= mid ? 'long' : 'short';
          return buildSetup({
            action: 'WAIT',
            direction: bias,
            entry: c.close,
            stopLoss: bias === 'long' ? lo : up,
            takeProfit: bias === 'long' ? up : lo,
            confidence: 42,
            condition: 'Inside the Donchian channel',
            reasons: [`Price ${fmtNum(c.close, 5)} is between the channel bands ${fmtNum(lo, 5)}–${fmtNum(up, 5)}.`],
            metrics,
            trigger: `A close outside ${fmtNum(up, 5)} (BUY) or ${fmtNum(lo, 5)} (SELL)`,
          });
        },
      };
    },
  };

export const BREAKOUT_STRATEGIES: StrategyDefinition[] = [
  srZoneBreakout,
  londonBreakout,
  asianRangeBreakout,
  nySessionBreakout,
  orb30m,
  volatilitySqueeze,
  donchianBreakout,
];
