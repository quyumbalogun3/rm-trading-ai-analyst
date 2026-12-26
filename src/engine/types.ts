// Shared analytics types for RM Trading AI Analyst.
// All analytics run on DEMO candles unless a live provider is connected later.

export type TimeframeId = 'M1' | 'M5' | 'M15' | 'M30' | 'H1' | 'H4' | 'D1' | 'W1';

export type Action = 'BUY' | 'SELL' | 'WAIT' | 'CONSOLIDATION' | 'NO SETUP';

export type Direction = 'long' | 'short' | 'neutral';

export type MaybeNum = number | null;

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Metric {
  label: string;
  value: string;
  tone?: 'good' | 'bad' | 'neutral';
}

export interface StrategySetup {
  action: Action;
  direction: Direction;
  /** True only for actionable BUY / SELL setups. */
  actionable: boolean;
  confidence: number;
  entry: MaybeNum;
  stopLoss: MaybeNum;
  takeProfit: MaybeNum;
  riskReward: MaybeNum;
  /** Market condition label, e.g. Trending, Ranging, Volatile, Consolidation. */
  condition: string;
  reasons: string[];
  metrics: Metric[];
  /** What needs to happen before a WAIT / CONSOLIDATION state becomes actionable. */
  trigger?: string;
}

export interface Marker {
  index: number;
  type: 'buy' | 'sell';
  price: number;
  label?: string;
}

export interface Zone {
  low: number;
  high: number;
  label: string;
  kind: 'support' | 'resistance';
}

export interface ChartLevels {
  entry?: MaybeNum;
  stopLoss?: MaybeNum;
  takeProfit?: MaybeNum;
  direction?: Direction;
}

export interface PreparedStrategy {
  /** Index from which evaluate() returns meaningful results. */
  warmup: number;
  evaluate(index: number): StrategySetup;
  /** Optional indicator series for strategy-specific chart overlays. */
  series?: Record<string, MaybeNum[]>;
  /** Optional custom zones. */
  zones?: () => Zone[];
}

export type StrategyCategory = 'Trend' | 'Momentum & Reversal' | 'Breakout & Range' | 'Price Action';

export interface StrategyDefinition {
  id: string;
  number: number;
  name: string;
  shortName: string;
  category: StrategyCategory;
  description: string;
  methodology: string;
  bestTimeframes: TimeframeId[];
  riskProfile: 'Conservative' | 'Balanced' | 'Aggressive';
  prepare(candles: Candle[]): PreparedStrategy;
}

export type PairGroup = 'major' | 'minor' | 'exotic';

export interface PairInfo {
  symbol: string;
  base: string;
  quote: string;
  group: PairGroup;
  digits: number;
  pipSize: number;
  demoBase: number;
  name: string;
}
