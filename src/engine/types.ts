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
  /** Optional colour/tag used when several strategies share one chart. */
  color?: string;
  tag?: string;
}

export interface Zone {
  low: number;
  high: number;
  label: string;
  kind: 'support' | 'resistance';
  color?: string;
  tag?: string;
  /** Originating timeframe of the validated candle dataset. */
  timeframe?: string;
  /** Originating registered strategy name. */
  strategy?: string;
  /** Originating strategy identifier. */
  strategyId?: string;
}

export interface ChartLevels {
  entry?: MaybeNum;
  stopLoss?: MaybeNum;
  takeProfit?: MaybeNum;
  tp1?: MaybeNum;
  tp2?: MaybeNum;
  tp3?: MaybeNum;
  direction?: Direction;
  color?: string;
  tag?: string;
}

/** Strategy-relevant market structure drawn directly on the chart. */
export type ChartStructureKind =
  | 'support'
  | 'resistance'
  | 'supply'
  | 'demand'
  | 'order_block'
  | 'fvg'
  | 'bos'
  | 'choch'
  | 'liquidity_sweep';

export interface ChartStructure {
  id: string;
  kind: ChartStructureKind;
  /** Price bounds of the zone / level (low === high for a line). */
  low: number;
  high: number;
  /** Candle index range covered by the drawing. */
  startIndex: number;
  endIndex: number;
  label: string;
  bias?: 'bullish' | 'bearish' | 'neutral';
  color?: string;
  tag?: string;
  /** Originating timeframe of the validated candle dataset. */
  timeframe?: string;
  /** Originating registered strategy name. */
  strategy?: string;
  /** Originating strategy identifier. */
  strategyId?: string;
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

export type StrategyCategory = 'Trend' | 'Oscillator' | 'Breakout' | 'Volume' | 'Price Action';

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

export type PairGroup = 'major' | 'minor' | 'exotic' | 'crypto';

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
