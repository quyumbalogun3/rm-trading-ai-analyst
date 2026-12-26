// Analysis facade: runs one strategy engine over a candle series and returns
// everything the UI needs (current setup, historical markers, chart series and
// support/resistance zones) plus helpers for batch analysis and comparison.

import type { Candle, Marker, MaybeNum, PreparedStrategy, StrategyDefinition, StrategySetup, Zone } from './types';
import { collectMarkers, detectZones } from './strategies/helpers';
import { runBacktest, type BacktestResult } from './backtest';

export interface StrategyRun {
  strategyId: string;
  setup: StrategySetup;
  markers: Marker[];
  zones: Zone[];
  series: Record<string, MaybeNum[]>;
  warmup: number;
}

/** Evaluate the latest bar of a strategy and collect its chart overlays. */
export function runStrategy(strategy: StrategyDefinition, candles: Candle[]): StrategyRun {
  const zones = detectZones(candles);
  if (candles.length === 0) {
    throw new Error('No candles supplied to strategy runner.');
  }
  const prepared: PreparedStrategy = strategy.prepare(candles);
  const lastIndex = candles.length - 1;
  const setup = lastIndex >= prepared.warmup
    ? prepared.evaluate(lastIndex)
    : {
        action: 'NO SETUP' as const,
        direction: 'neutral' as const,
        actionable: false,
        confidence: 0,
        entry: null,
        stopLoss: null,
        takeProfit: null,
        riskReward: null,
        condition: 'Insufficient data for this strategy',
        reasons: [`Needs at least ${prepared.warmup + 1} candles; ${candles.length} loaded.`],
        metrics: [],
      };
  const markers = collectMarkers(prepared, candles, Math.max(prepared.warmup, candles.length - 220), 16, 1);
  const series = prepared.series ?? {};
  return { strategyId: strategy.id, setup, markers, zones, series, warmup: prepared.warmup };
}

export interface BatchResult {
  strategy: StrategyDefinition;
  setup: StrategySetup;
}

/** Run every strategy independently on the same candle series. */
export function runAllStrategies(strategies: StrategyDefinition[], candles: Candle[]): BatchResult[] {
  const zones = detectZones(candles).length; // warm cache? not needed, just evaluates each engine
  void zones;
  return strategies.map((strategy) => {
    const prepared = strategy.prepare(candles);
    const lastIndex = candles.length - 1;
    const setup =
      lastIndex >= prepared.warmup
        ? prepared.evaluate(lastIndex)
        : {
            action: 'NO SETUP' as const,
            direction: 'neutral' as const,
            actionable: false,
            confidence: 0,
            entry: null,
            stopLoss: null,
            takeProfit: null,
            riskReward: null,
            condition: 'Insufficient data for this strategy',
            reasons: [`Needs at least ${prepared.warmup + 1} candles; ${candles.length} loaded.`],
            metrics: [],
          };
    return { strategy, setup };
  });
}

/** Backtest one strategy on a candle series. */
export function backtestStrategy(strategy: StrategyDefinition, candles: Candle[], pipSize: number, spreadPips = 1.2): BacktestResult {
  return runBacktest(strategy, candles, { pipSize, spreadPips });
}

/** Count setups per action for summary tiles. */
export function countActions(results: BatchResult[]): Record<string, number> {
  const out: Record<string, number> = { BUY: 0, SELL: 0, WAIT: 0, CONSOLIDATION: 0, 'NO SETUP': 0 };
  for (const r of results) {
    out[r.setup.action] = (out[r.setup.action] ?? 0) + 1;
  }
  return out;
}
