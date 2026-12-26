// Bar-by-bar backtest engine used by the Backtesting page and each strategy page.
// Trades are simulated on demo candles with next-bar entry, conservative
// stop-first resolution when both stop and target lie in a bar's range, and an
// optional per-trade spread cost expressed in pips. No real orders are placed.

import type { Candle, StrategyDefinition } from './types';
import { atrAt } from './strategies/helpers';
import { atr } from './indicators';

export interface BacktestTrade {
  id: number;
  direction: 'long' | 'short';
  entryIndex: number;
  exitIndex: number;
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  stopLoss: number;
  takeProfit: number;
  outcome: 'take-profit' | 'stop-loss' | 'time-exit' | 'end-of-data';
  bars: number;
  pips: number;
  rMultiple: number;
  confidence: number;
}

export interface BacktestStats {
  trades: number;
  wins: number;
  losses: number;
  breakeven: number;
  winRate: number;
  profitFactor: number | null;
  expectancyR: number;
  avgR: number;
  netR: number;
  totalPips: number;
  maxDrawdownR: number;
  longTrades: number;
  shortTrades: number;
  longestWinStreak: number;
  longestLossStreak: number;
  equityCurve: { trade: number; cumulativeR: number }[];
  maxConsecutiveLosses: number;
}

export interface BacktestOptions {
  warmup?: number;
  maxBarsInTrade?: number;
  pipSize?: number;
  spreadPips?: number;
  riskPercent?: number;
  sampleStride?: number;
}

export interface BacktestResult {
  trades: BacktestTrade[];
  stats: BacktestStats;
  signals: { index: number; action: 'BUY' | 'SELL'; confidence: number }[];
}

function emptyStats(): BacktestStats {
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    breakeven: 0,
    winRate: 0,
    profitFactor: null,
    expectancyR: 0,
    avgR: 0,
    netR: 0,
    totalPips: 0,
    maxDrawdownR: 0,
    longTrades: 0,
    shortTrades: 0,
    longestWinStreak: 0,
    longestLossStreak: 0,
    equityCurve: [],
    maxConsecutiveLosses: 0,
  };
}

export function runBacktest(
  strategy: StrategyDefinition,
  candles: Candle[],
  options: BacktestOptions = {}
): BacktestResult {
  const n = candles.length;
  const pipSize = options.pipSize && options.pipSize > 0 ? options.pipSize : 0.0001;
  const spreadPips = Math.max(0, options.spreadPips ?? 0);
  const maxBars = Math.max(4, options.maxBarsInTrade ?? 60);
  const stride = Math.max(1, Math.floor(options.sampleStride ?? 1));
  const minBars = Math.max(60, options.warmup ?? 80);

  if (n < minBars) {
    return { trades: [], stats: emptyStats(), signals: [] };
  }

  const prepared = strategy.prepare(candles);
  const atrSeries = atr(candles, 14);
  const trades: BacktestTrade[] = [];
  const signals: { index: number; action: 'BUY' | 'SELL'; confidence: number }[] = [];
  let nextTradeId = 1;
  let openUntil = -1; // index of the bar on which the last trade closed
  let i = Math.max(prepared.warmup, minBars - 30);

  while (i < n - 2) {
    if (i <= openUntil) {
      i += 1;
      continue;
    }
    const setup = prepared.evaluate(i);
    if (setup.action !== 'BUY' && setup.action !== 'SELL') {
      i += stride;
      continue;
    }
    const actionable = setup.action === 'BUY';
    signals.push({ index: i, action: setup.action, confidence: setup.confidence });

    const entryBar = candles[i + 1];
    const rawEntry = setup.entry ?? entryBar.open;
    const direction: 'long' | 'short' = actionable ? 'long' : 'short';
    const atrApprox = atrAt(atrSeries, i);
    // Use the engine's stop/target when valid; otherwise ATR fallback.
    let stop = setup.stopLoss ?? (direction === 'long' ? rawEntry - atrApprox * 1.5 : rawEntry + atrApprox * 1.5);
    let target = setup.takeProfit ?? (direction === 'long' ? rawEntry + atrApprox * 3 : rawEntry - atrApprox * 3);
    if (direction === 'long' && !(stop < rawEntry && target > rawEntry)) {
      stop = rawEntry - atrApprox * 1.5;
      target = rawEntry + atrApprox * 3;
    }
    if (direction === 'short' && !(stop > rawEntry && target < rawEntry)) {
      stop = rawEntry + atrApprox * 1.5;
      target = rawEntry - atrApprox * 3;
    }

    const riskPerUnit = Math.abs(rawEntry - stop);
    if (!(riskPerUnit > 0)) {
      i += stride;
      continue;
    }

    let exitIndex = -1;
    let exitPrice = rawEntry;
    let outcome: BacktestTrade['outcome'] = 'end-of-data';
    const lastIndex = Math.min(n - 1, i + maxBars);
    for (let j = i + 1; j <= lastIndex; j += 1) {
      const b = candles[j];
      if (direction === 'long') {
        // Conservative: stop checked first if both levels are touched.
        if (b.low <= stop) {
          exitIndex = j;
          exitPrice = stop;
          outcome = 'stop-loss';
          break;
        }
        if (b.high >= target) {
          exitIndex = j;
          exitPrice = target;
          outcome = 'take-profit';
          break;
        }
      } else {
        if (b.high >= stop) {
          exitIndex = j;
          exitPrice = stop;
          outcome = 'stop-loss';
          break;
        }
        if (b.low <= target) {
          exitIndex = j;
          exitPrice = target;
          outcome = 'take-profit';
          break;
        }
      }
      if (j === lastIndex) {
        exitIndex = j;
        exitPrice = b.close;
        outcome = j === n - 1 ? 'end-of-data' : 'time-exit';
      }
    }
    if (exitIndex < 0) {
      exitIndex = lastIndex;
      exitPrice = candles[lastIndex].close;
    }

    // Spread cost expressed in R: spread (pips → price) / risk.
    const cost = (spreadPips * pipSize) / riskPerUnit;
    const grossPips = ((exitPrice - rawEntry) / pipSize) * (direction === 'long' ? 1 : -1);
    const pips = grossPips - spreadPips;
    const rMultiple = Number((pips * pipSize / riskPerUnit).toFixed(3));

    trades.push({
      id: nextTradeId,
      direction,
      entryIndex: i + 1,
      exitIndex,
      entryTime: entryBar.time,
      exitTime: candles[exitIndex].time,
      entry: rawEntry,
      exit: exitPrice,
      stopLoss: stop,
      takeProfit: target,
      outcome,
      bars: Math.max(1, exitIndex - i),
      pips: Number(pips.toFixed(1)),
      rMultiple: cost > 0 ? Number((rMultiple).toFixed(3)) : rMultiple,
      confidence: setup.confidence,
    });
    nextTradeId += 1;
    openUntil = exitIndex;
    i = exitIndex + 1;
  }

  return { trades, stats: computeStats(trades), signals };
}

export function computeStats(trades: BacktestTrade[]): BacktestStats {
  if (trades.length === 0) return emptyStats();
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let totalPips = 0;
  let longTrades = 0;
  let shortTrades = 0;
  let winStreak = 0;
  let lossStreak = 0;
  let longestWin = 0;
  let longestLoss = 0;
  const equityCurve: { trade: number; cumulativeR: number }[] = [];
  let cumulative = 0;
  let peak = 0;
  let maxDrawdown = 0;

  for (const t of trades) {
    if (t.direction === 'long') longTrades += 1;
    else shortTrades += 1;
    totalPips += t.pips;
    if (t.rMultiple > 0.01) {
      wins += 1;
      grossWin += t.rMultiple;
      winStreak += 1;
      lossStreak = 0;
    } else if (t.rMultiple < -0.01) {
      losses += 1;
      grossLoss += Math.abs(t.rMultiple);
      lossStreak += 1;
      winStreak = 0;
    } else {
      breakeven += 1;
      winStreak = 0;
      lossStreak = 0;
    }
    longestWin = Math.max(longestWin, winStreak);
    longestLoss = Math.max(longestLoss, lossStreak);
    cumulative += t.rMultiple;
    equityCurve.push({ trade: t.id, cumulativeR: Number(cumulative.toFixed(3)) });
    peak = Math.max(peak, cumulative);
    maxDrawdown = Math.max(maxDrawdown, peak - cumulative);
  }

  const netR = Number(cumulative.toFixed(3));
  return {
    trades: trades.length,
    wins,
    losses,
    breakeven,
    winRate: Number(((wins / trades.length) * 100).toFixed(1)),
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? null : 0,
    expectancyR: Number((netR / trades.length).toFixed(3)),
    avgR: Number((netR / trades.length).toFixed(3)),
    netR,
    totalPips: Number(totalPips.toFixed(1)),
    maxDrawdownR: Number(maxDrawdown.toFixed(3)),
    longTrades,
    shortTrades,
    longestWinStreak: longestWin,
    longestLossStreak: longestLoss,
    equityCurve,
    maxConsecutiveLosses: longestLoss,
  };
}
