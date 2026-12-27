// RM OVERALL PAIR SIGNAL engine.
//
// Runs every registered strategy independently on the selected pair/timeframe,
// combines their confidence- and quality-weighted directional votes with market
// structure, condition and multi-timeframe confirmation, and produces ONE
// overall BUY / SELL / WAIT verdict.
//
// Key guarantees:
//  - NO SETUP, WAIT, CONSOLIDATION and invalid/non-actionable results never
//    cast directional votes; they are reported and counted separately.
//  - The side with the highest raw vote count is never picked blindly: weighted
//    evidence, conflict ratio, structure and timeframe agreement all gate the
//    verdict and BUY/SELL is never forced.
//  - Missing, non-finite, insufficient or stale candles yield an unavailable
//    WAIT result with no trade levels.
//  - DEMO candles are clearly flagged; the result is never presented as a live
//    trading recommendation and carries `liveReady: false`.
//  - Trade levels are a weighted consensus of supporting strategies' own real
//    entry/stop/target setups. If fewer than two coherent setups exist, no
//    levels are drawn.

import type {
  Action,
  Candle,
  ChartLevels,
  Direction,
  MaybeNum,
  StrategyCategory,
  StrategyDefinition,
  StrategySetup,
  TimeframeId,
} from './types';
import { runAllStrategies } from './analysis';
import {
  analyzeTimeframe,
  buildTopDown,
  timeframeWeight,
  type TimeframeAnalysis,
} from './topdown';
import { clamp, roundPrice } from './strategies/helpers';
import {
  REQUIRED_TOP_DOWN_TIMEFRAMES,
  buildCompositeProvenance,
  normalizeCandleProvenance,
  strategyProvenanceFor,
  type CandleProvenance,
  type CandleProvenanceInput,
  type CompositeProvenance,
  type StrategyProvenance,
} from './provenance';
import { validateTradeLevels } from './tradeDecision';

export type OverallSignalAction = 'BUY' | 'SELL' | 'WAIT';

export interface OverallSignalOptions {
  strategies: StrategyDefinition[];
  candles: Candle[];
  timeframe: TimeframeId;
  /** Independent candle series for each timeframe (M1..W1). */
  topDown?: Partial<Record<TimeframeId, Candle[]>>;
  symbol?: string;
  exchange?: string | null;
  /** Payload provenance; defaults to DEMO when omitted. */
  dataSource?: 'DEMO' | 'LIVE';
  isLive?: boolean;
  /** Verified metadata for the selected timeframe payload. */
  provenance?: CandleProvenanceInput | null;
  /** Verified metadata for each independent top-down timeframe payload. */
  topDownProvenance?: Partial<Record<TimeframeId, CandleProvenanceInput>>;
  /** Clock override used for stale-data validation/tests. */
  now?: number;
}

export interface OverallStrategyResult {
  id: string;
  number: number;
  name: string;
  shortName: string;
  category: StrategyCategory | string;
  action: Action;
  direction: Direction;
  confidence: number;
  condition: string;
  riskReward: MaybeNum;
  entry: MaybeNum;
  stopLoss: MaybeNum;
  takeProfit: MaybeNum;
  /** True only for a valid, confirmed BUY/SELL directional vote. */
  validDirectional: boolean;
  /** Effective weight used in the overall calculation. */
  weight: number;
  excludedReason: string | null;
  reasons: string[];
  timeframe?: TimeframeId;
  source?: 'LIVE' | 'DEMO' | 'UNAVAILABLE';
  isLive?: boolean;
  provider?: string | null;
  latestCandleAt?: string | null;
  candleCount?: number;
  dataValid?: boolean;
}

export interface OverallTimeframeRow {
  timeframe: TimeframeId;
  weight: number;
  signal: Action;
  direction: Direction;
  confidence: number;
  condition: string;
  trend: string;
  adx: MaybeNum;
  rsi: MaybeNum;
  /** agrees = supports the overall direction; conflicts = opposes it. */
  stance: 'agrees' | 'conflicts' | 'neutral';
  reasons: string[];
  source?: 'LIVE' | 'DEMO' | 'UNAVAILABLE';
  isLive?: boolean;
  latestCandleAt?: string | null;
  provider?: string | null;
}

export interface OverallConfidencePart {
  label: string;
  points: number;
  detail: string;
}

export interface OverallTradeLevels extends ChartLevels {
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  takeProfit: number;
  riskReward: number;
  tag: string;
  sourceStrategies: string[];
}

export interface OverallPairSignal {
  valid: boolean;
  signal: OverallSignalAction;
  /** True only when the verdict is a supported BUY or SELL. */
  actionable: boolean;
  confidence: number;
  confidenceExplanation: string;
  confidenceParts: OverallConfidencePart[];
  dataStatus: 'DEMO' | 'LIVE' | 'UNAVAILABLE';
  liveReady: boolean;
  demoNotice: string | null;
  blockReason: string | null;
  symbol: string;
  exchange: string | null;
  timeframe: TimeframeId;
  score: number;
  thresholds: { entry: number };
  counts: {
    buy: number;
    sell: number;
    wait: number;
    consolidation: number;
    noSetup: number;
    invalid: number;
  };
  strategies: OverallStrategyResult[];
  supporting: OverallStrategyResult[];
  conflicting: OverallStrategyResult[];
  neutral: OverallStrategyResult[];
  marketCondition: string;
  structure: {
    signal: Action;
    direction: Direction;
    confidence: number;
    trend: string;
    adx: MaybeNum;
    rsi: MaybeNum;
    volatilityPct: number;
    condition: string;
  } | null;
  scoreParts: {
    strategyComponent: number;
    structureComponent: number;
    mtfComponent: number;
    conflictPenalty: number;
    buyWeighted: number;
    sellWeighted: number;
    conflictRatio: number;
  };
  timeframeRows: OverallTimeframeRow[];
  timeframeAvailable: boolean;
  timeframeAgreement: string;
  timeframeConflicts: string[];
  reasons: string[];
  levels: OverallTradeLevels | null;
  levelSources: string[];
  provenance: CompositeProvenance;
  strategyProvenance: StrategyProvenance[];
}

const TF_ORDER: TimeframeId[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];

const TF_MINUTES: Record<TimeframeId, number> = {
  M1: 1,
  M5: 5,
  M15: 15,
  M30: 30,
  H1: 60,
  H4: 240,
  D1: 1440,
  W1: 10080,
};

const CATEGORY_QUALITY: Record<string, number> = {
  Trend: 1.08,
  Breakout: 1.04,
  Volume: 1.0,
  'Price Action': 1.0,
  Oscillator: 0.95,
};

/** Minimum absolute composite score (0..100) required for BUY/SELL. */
const ENTRY_THRESHOLD = 16;
/** Weighted conflict ratio at/above which the verdict is forced to WAIT. */
const MAX_CONFLICT_RATIO = 0.35;
/** Minimum number of agreeing actionable strategies for BUY/SELL. */
const MIN_AGREEING = 2;
/** Minimum number of valid directional strategies to consider a trade. */
const MIN_DIRECTIONAL = 3;

function emptyCounts() {
  return { buy: 0, sell: 0, wait: 0, consolidation: 0, noSetup: 0, invalid: 0 };
}

function baseResult(options: OverallSignalOptions, composite?: CompositeProvenance): OverallPairSignal {
  const { symbol = '', exchange = null, timeframe, dataSource = 'DEMO', isLive = false } = options;
  const liveStatus = Boolean(isLive) && dataSource === 'LIVE' && (!composite || composite.dataStatus === 'LIVE');
  const status = composite ? composite.dataStatus : liveStatus ? 'LIVE' : 'DEMO';
  const fallbackProvenance: CompositeProvenance = composite ?? {
    dataStatus: status,
    liveReady: liveStatus,
    provider: null,
    latestCandleAt: null,
    requiredTimeframes: [timeframe],
    timeframes: {},
    missingTimeframes: [],
    demoTimeframes: status === 'DEMO' ? [timeframe] : [],
    liveTimeframes: status === 'LIVE' ? [timeframe] : [],
    note: status === 'DEMO' ? 'DEMO candles are illustrative, not a live recommendation.' : null,
  };
  return {
    valid: false,
    signal: 'WAIT',
    actionable: false,
    confidence: 0,
    confidenceExplanation: 'No overall signal was calculated because the market data is unavailable or invalid.',
    confidenceParts: [],
    dataStatus: status,
    liveReady: status === 'LIVE' && liveStatus,
    demoNotice: status === 'LIVE'
      ? null
      : status === 'DEMO'
        ? `Calculated from DEMO or mixed-source candles — not a live trading recommendation.${fallbackProvenance.note ? ` ${fallbackProvenance.note}` : ''}`
        : null,
    blockReason: null,
    symbol,
    exchange,
    timeframe,
    score: 0,
    thresholds: { entry: ENTRY_THRESHOLD },
    counts: emptyCounts(),
    strategies: [],
    supporting: [],
    conflicting: [],
    neutral: [],
    marketCondition: 'Unavailable',
    structure: null,
    scoreParts: {
      strategyComponent: 0,
      structureComponent: 0,
      mtfComponent: 0,
      conflictPenalty: 0,
      buyWeighted: 0,
      sellWeighted: 0,
      conflictRatio: 0,
    },
    timeframeRows: [],
    timeframeAvailable: false,
    timeframeAgreement: 'Multi-timeframe confirmation unavailable.',
    timeframeConflicts: [],
    reasons: [],
    levels: null,
    levelSources: [],
    provenance: fallbackProvenance,
    strategyProvenance: [],
  };
}

function blockedResult(options: OverallSignalOptions, reason: string, dataUnavailable: boolean, composite?: CompositeProvenance): OverallPairSignal {
  const base = baseResult(options, composite);
  if (dataUnavailable) {
    base.dataStatus = 'UNAVAILABLE';
    base.demoNotice = null;
    base.liveReady = false;
  }
  base.blockReason = reason;
  base.reasons = [
    reason,
    'BUY / SELL is withheld until valid, fresh and sufficient market data is available.',
  ];
  return base;
}

/** Validate the candle series for missing/invalid/stale/insufficient data. */
function validateCandles(candles: Candle[], timeframe: TimeframeId, now: number): string | null {
  if (!Array.isArray(candles) || candles.length === 0) {
    return 'Market data is unavailable: no candles were returned for the selected pair/timeframe.';
  }
  if (candles.length < 30) {
    return `Insufficient market data: only ${candles.length} candles loaded for ${timeframe} (30 required).`;
  }
  let previousTime = -Infinity;
  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (
      !c ||
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.open <= 0 ||
      c.high <= 0 ||
      c.low <= 0 ||
      c.close <= 0 ||
      c.high < c.low
    ) {
      return `Invalid market data: candle ${i + 1} contains missing or non-finite price values.`;
    }
    if (c.time <= previousTime) {
      return `Invalid market data: candle timestamps are not strictly increasing at candle ${i + 1}.`;
    }
    previousTime = c.time;
  }
  const last = candles[candles.length - 1];
  const timeframeMs = TF_MINUTES[timeframe] * 60_000;
  const age = now - last.time;
  if (age > timeframeMs * 3) {
    const ageLabel = age > 86_400_000 ? `${(age / 86_400_000).toFixed(1)} days` : `${(age / 3_600_000).toFixed(1)} hours`;
    return `Market data is stale: the latest ${timeframe} candle is ${ageLabel} old (limit ${TF_MINUTES[timeframe] * 3} minutes).`;
  }
  if (age < -timeframeMs * 3) {
    return `Invalid market data: candle timestamps are in the future for ${timeframe}.`;
  }
  return null;
}

function rrQuality(rr: MaybeNum): { weight: number; note: string } {
  if (rr === null || !Number.isFinite(rr)) return { weight: 0.8, note: 'no risk/reward reported' };
  if (rr >= 2) return { weight: 1.15, note: `R:R ${rr.toFixed(2)} (high quality)` };
  if (rr >= 1.2) return { weight: 1.05, note: `R:R ${rr.toFixed(2)}` };
  if (rr >= 1) return { weight: 1.0, note: `R:R ${rr.toFixed(2)}` };
  return { weight: 0.82, note: `R:R ${rr.toFixed(2)} (below 1R)` };
}

function invalidStrategyResult(
  strategy: StrategyDefinition,
  action: Action,
  setup: Partial<StrategySetup>,
  reason: string
): OverallStrategyResult {
  return {
    id: strategy.id,
    number: strategy.number,
    name: strategy.name,
    shortName: strategy.shortName,
    category: strategy.category,
    action,
    direction: setup.direction ?? 'neutral',
    confidence: Number.isFinite(setup.confidence) ? Number(setup.confidence) : 0,
    condition: setup.condition ?? 'Invalid result',
    riskReward: setup.riskReward ?? null,
    entry: setup.entry ?? null,
    stopLoss: setup.stopLoss ?? null,
    takeProfit: setup.takeProfit ?? null,
    validDirectional: false,
    weight: 0,
    excludedReason: reason,
    reasons: setup.reasons ?? [reason],
  };
}

function evaluateStrategy(strategy: StrategyDefinition, candles: Candle[]): OverallStrategyResult {
  let setup: StrategySetup;
  try {
    const batch = runAllStrategies([strategy], candles);
    if (!batch.length || !batch[0]?.setup) {
      return invalidStrategyResult(strategy, 'NO SETUP', {}, 'Strategy engine returned no result.');
    }
    setup = batch[0].setup;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Strategy engine failed';
    return invalidStrategyResult(strategy, 'NO SETUP', {}, `Strategy engine error: ${message}`);
  }

  const action = setup.action;
  const base = {
    id: strategy.id,
    number: strategy.number,
    name: strategy.name,
    shortName: strategy.shortName,
    category: strategy.category,
    action,
    direction: setup.direction,
    confidence: Number.isFinite(setup.confidence) ? clamp(Math.round(setup.confidence), 0, 100) : 0,
    condition: setup.condition || 'Unknown',
    riskReward: setup.riskReward !== null && Number.isFinite(setup.riskReward) ? setup.riskReward : null,
    entry: setup.entry !== null && Number.isFinite(setup.entry) ? setup.entry : null,
    stopLoss: setup.stopLoss !== null && Number.isFinite(setup.stopLoss) ? setup.stopLoss : null,
    takeProfit: setup.takeProfit !== null && Number.isFinite(setup.takeProfit) ? setup.takeProfit : null,
    reasons: Array.isArray(setup.reasons) ? setup.reasons.slice(0, 3) : [],
  };

  if (action === 'NO SETUP') {
    return {
      ...base,
      validDirectional: false,
      weight: 0,
      excludedReason: setup.trigger || 'No setup on the current candles — excluded from directional votes.',
    };
  }
  if (action === 'WAIT' || action === 'CONSOLIDATION') {
    return { ...base, validDirectional: false, weight: 0, excludedReason: null };
  }

  // Action is BUY or SELL. Only confirmed, coherent, finite-confident directional
  // setups cast a vote; anything else is excluded and reported as invalid.
  const expectedDirection = action === 'BUY' ? 'long' : 'short';
  if (!setup.actionable) {
    return {
      ...base,
      validDirectional: false,
      weight: 0,
      excludedReason: 'Directional label without confirmation (actionable=false) — excluded from directional votes.',
    };
  }
  if (setup.direction !== expectedDirection) {
    return {
      ...base,
      validDirectional: false,
      weight: 0,
      excludedReason: `Direction (${setup.direction}) contradicts action (${action}) — excluded from directional votes.`,
    };
  }
  if (!(base.confidence > 0)) {
    return {
      ...base,
      validDirectional: false,
      weight: 0,
      excludedReason: 'Confidence is missing or zero — excluded from directional votes.',
    };
  }

  const quality = CATEGORY_QUALITY[strategy.category] ?? 1;
  const rr = rrQuality(base.riskReward);
  const weight = (base.confidence / 100) * rr.weight * quality;
  return {
    ...base,
    validDirectional: true,
    weight: Number(weight.toFixed(4)),
    excludedReason: null,
  };
}

/** Remove timestamp/timeframe from a setup so it can be stored compactly. */
function toTimeframeRow(a: TimeframeAnalysis, signalForStance: OverallSignalAction): OverallTimeframeRow {
  let stance: OverallTimeframeRow['stance'];
  if (signalForStance === 'WAIT') {
    stance = a.signal === 'WAIT' || a.signal === 'CONSOLIDATION' ? 'agrees' : 'conflicts';
  } else if (a.signal === signalForStance) {
    stance = 'agrees';
  } else if (a.signal === 'BUY' || a.signal === 'SELL') {
    stance = 'conflicts';
  } else {
    stance = 'neutral';
  }
  return {
    timeframe: a.timeframe,
    weight: timeframeWeight(a.timeframe),
    signal: a.signal,
    direction: a.direction,
    confidence: Number.isFinite(a.confidence) ? clamp(Math.round(a.confidence), 0, 100) : 0,
    condition: a.condition,
    trend: a.trend,
    adx: a.adx,
    rsi: a.rsi,
    stance,
    reasons: a.reasons,
  };
}

type LevelSource = OverallStrategyResult;

function consensusLevels(side: 'BUY' | 'SELL', items: LevelSource[]): OverallTradeLevels | null {
  const dir = side === 'BUY' ? 1 : -1;
  const usable = items.filter((it) => {
    if (!it.validDirectional || it.action !== side) return false;
    const { entry, stopLoss, takeProfit } = it;
    if (entry === null || stopLoss === null || takeProfit === null) return false;
    if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || !Number.isFinite(takeProfit)) return false;
    if (entry <= 0 || stopLoss <= 0 || takeProfit <= 0) return false;
    if (dir === 1) {
      if (!(stopLoss < entry) || !(takeProfit > entry)) return false;
    } else if (!(stopLoss > entry) || !(takeProfit < entry)) return false;
    if (!(it.weight > 0)) return false;
    return true;
  });
  // Never fabricate levels from a single strategy or when evidence is thin.
  if (usable.length < 2) return null;

  let weightSum = 0;
  let entrySum = 0;
  let stopSum = 0;
  let targetSum = 0;
  for (const it of usable) {
    weightSum += it.weight;
    entrySum += (it.entry as number) * it.weight;
    stopSum += (it.stopLoss as number) * it.weight;
    targetSum += (it.takeProfit as number) * it.weight;
  }
  if (!(weightSum > 0)) return null;
  const entryRaw = entrySum / weightSum;
  const stopRaw = stopSum / weightSum;
  const targetRaw = targetSum / weightSum;
  const risk = Math.abs(entryRaw - stopRaw);
  if (!(risk > 0)) return null;

  const entry = roundPrice(entryRaw);
  const stopLoss = roundPrice(stopRaw);
  if (dir === 1 && !(stopLoss < entry)) return null;
  if (dir === -1 && !(stopLoss > entry)) return null;

  const actualRisk = Math.abs(entry - stopLoss);
  if (!(actualRisk > 0)) return null;
  const targetDistance = Math.abs(targetRaw - entry);
  const rr2 = targetDistance / actualRisk;
  if (!Number.isFinite(rr2) || rr2 < 0.8) return null;

  // TP1 is the 1R milestone, TP2 the weighted consensus of the supporting
  // strategies' own take-profit levels, TP3 a one-risk extension beyond TP2.
  const tp1 = entry + dir * actualRisk;
  const tp2 = entry + dir * actualRisk * rr2;
  const tp3 = entry + dir * actualRisk * (rr2 + 1);
  if (dir === 1 && !(tp3 > tp2 && tp2 > tp1 && tp1 > entry)) return null;
  if (dir === -1 && !(tp3 < tp2 && tp2 < tp1 && tp1 < entry)) return null;

  const names = usable.map((it) => `#${it.number} ${it.shortName}`);
  return {
    entry,
    stopLoss,
    takeProfit: roundPrice(tp2),
    tp1: roundPrice(tp1),
    tp2: roundPrice(tp2),
    tp3: roundPrice(tp3),
    riskReward: Number(rr2.toFixed(2)),
    direction: side === 'BUY' ? 'long' : 'short',
    color: side === 'BUY' ? '#21c99b' : '#ff5d7a',
    tag: `OVERALL ${side}`,
    sourceStrategies: names,
  };
}

/**
 * Analyse all strategies on the selected pair/timeframe and produce one
 * overall BUY / SELL / WAIT signal. Never throws on bad/missing data.
 */
export function analyzeOverallPairSignal(options: OverallSignalOptions): OverallPairSignal {
  const { strategies, candles, timeframe, topDown } = options;
  const now = Number.isFinite(options.now) ? (options.now as number) : Date.now();
  const symbol = options.symbol ?? '';

  // Build verified provenance before scoring. LIVE is never inferred from the
  // provider status alone; every required timeframe must carry evidence.
  const currentProvenance: CandleProvenance = normalizeCandleProvenance(options.provenance, {
    symbol,
    timeframe,
    candles: Array.isArray(candles) ? candles : [],
  });
  const topDownInput: Partial<Record<TimeframeId, Candle[]>> = topDown && Object.keys(topDown).length > 0
    ? { ...topDown, [timeframe]: candles }
    : {};
  const required: TimeframeId[] = topDown && Object.keys(topDown).length > 0
    ? REQUIRED_TOP_DOWN_TIMEFRAMES
    : [timeframe];
  const tfProvenance: Partial<Record<TimeframeId, CandleProvenance>> = {};
  for (const tf of required) {
    if (tf === timeframe) {
      tfProvenance[tf] = currentProvenance;
      continue;
    }
    const series = topDownInput[tf] ?? [];
    const input = options.topDownProvenance?.[tf] ?? { source: 'DEMO', isLive: false };
    tfProvenance[tf] = normalizeCandleProvenance(input, { symbol, timeframe: tf, candles: series });
  }
  const composite = buildCompositeProvenance({
    symbol,
    current: currentProvenance,
    timeframes: tfProvenance,
    requiredTimeframes: required,
  });
  const effectiveOptions: OverallSignalOptions = {
    ...options,
    dataSource: composite.dataStatus === 'LIVE' ? 'LIVE' : 'DEMO',
    isLive: composite.liveReady,
  };

  const dataError = validateCandles(candles, timeframe, now);
  if (dataError) {
    const unavailable = composite.dataStatus === 'UNAVAILABLE' || !Array.isArray(candles) || candles.length === 0;
    return blockedResult(effectiveOptions, dataError, unavailable, composite);
  }

  const base = baseResult(effectiveOptions, composite);
  base.valid = true;

  // --- 1. Every strategy evaluated independently -------------------------
  const results: OverallStrategyResult[] = strategies.map((strategy) => evaluateStrategy(strategy, candles)).map((r) => ({
    ...r,
    timeframe,
    source: composite.dataStatus === 'UNAVAILABLE' ? 'UNAVAILABLE' : currentProvenance.source,
    isLive: currentProvenance.isLive,
    provider: currentProvenance.provider,
    latestCandleAt: currentProvenance.latestCandleAt,
    candleCount: currentProvenance.candleCount,
    dataValid: composite.dataStatus !== 'UNAVAILABLE',
  }));
  base.strategyProvenance = strategyProvenanceFor({ strategies, timeframe, provenance: currentProvenance });
  const counts = emptyCounts();
  for (const r of results) {
    if (r.action === 'NO SETUP') {
      counts.noSetup += 1;
    } else if (r.validDirectional && r.action === 'BUY') {
      counts.buy += 1;
    } else if (r.validDirectional && r.action === 'SELL') {
      counts.sell += 1;
    } else if (r.action === 'WAIT') {
      counts.wait += 1;
    } else if (r.action === 'CONSOLIDATION') {
      counts.consolidation += 1;
    } else {
      counts.invalid += 1;
    }
  }

  const buyItems = results.filter((r) => r.validDirectional && r.action === 'BUY');
  const sellItems = results.filter((r) => r.validDirectional && r.action === 'SELL');
  const neutralItems = results.filter((r) => r.action === 'WAIT' || r.action === 'CONSOLIDATION');

  const buyWeighted = buyItems.reduce((s, r) => s + r.weight, 0);
  const sellWeighted = sellItems.reduce((s, r) => s + r.weight, 0);
  const directionalWeight = buyWeighted + sellWeighted;
  const conflictRatio = directionalWeight > 0 ? Math.min(buyWeighted, sellWeighted) / directionalWeight : 0;
  const totalCount = Math.max(1, results.length);
  // Coverage-adjusted net vote strength roughly in −100..+100.
  const netVote = (((buyWeighted - sellWeighted) / totalCount) * 100 * 1.2);
  const strategyScore = clamp(netVote, -100, 100);

  // --- 2. Market structure / trend / condition on selected timeframe ----
  const structureAnalysis = analyzeTimeframe(timeframe, candles);
  const structure = {
    signal: structureAnalysis.signal,
    direction: structureAnalysis.direction,
    confidence: structureAnalysis.confidence,
    trend: structureAnalysis.trend,
    adx: structureAnalysis.adx,
    rsi: structureAnalysis.rsi,
    volatilityPct: structureAnalysis.volatilityPct,
    condition: structureAnalysis.condition,
  };
  const structureDir = structure.signal === 'BUY' ? 1 : structure.signal === 'SELL' ? -1 : 0;
  const structureScore = structureDir * (structure.confidence / 100) * 100;

  // --- 3. Multi-timeframe confirmation -----------------------------------
  const mergedTopDown: Partial<Record<TimeframeId, Candle[]>> = { ...(topDown ?? {}) };
  if (topDown && Object.keys(topDown).length > 0) {
    // Keep the selected timeframe in sync with the exact candles analysed here.
    mergedTopDown[timeframe] = candles;
  }
  const tfAnalyses: TimeframeAnalysis[] = [];
  for (const tf of TF_ORDER) {
    const series = mergedTopDown[tf];
    if (series && series.length >= 20) {
      try {
        tfAnalyses.push(analyzeTimeframe(tf, series));
      } catch {
        /* skip an unusable timeframe series, disclosed by the row count */
      }
    }
  }
  const timeframeAvailable = tfAnalyses.length >= 3;
  const topDownSummary = tfAnalyses.length > 0 ? buildTopDown(tfAnalyses) : null;
  const alignmentScore = topDownSummary ? topDownSummary.alignmentScore : 0;

  // --- 4. Composite score & decision gates -------------------------------
  const strategyComponent = strategyScore * (timeframeAvailable ? 0.52 : 0.62);
  const structureComponent = structureScore * (timeframeAvailable ? 0.23 : 0.38);
  const mtfComponent = timeframeAvailable ? alignmentScore * 0.25 : 0;
  const prePenalty = strategyComponent + structureComponent + mtfComponent;
  const conflictPenalty =
    conflictRatio > 0.2 && directionalWeight > 0 ? Math.sign(prePenalty || 1) * (conflictRatio - 0.2) * 40 : 0;
  const score = Number(clamp(prePenalty - conflictPenalty, -100, 100).toFixed(2));
  const absScore = Math.abs(score);

  const sideWanted: 'BUY' | 'SELL' | null = absScore >= ENTRY_THRESHOLD ? (score > 0 ? 'BUY' : 'SELL') : null;
  const sideSign = sideWanted === 'BUY' ? 1 : -1;
  const supportingCount = sideWanted === 'BUY' ? counts.buy : sideWanted === 'SELL' ? counts.sell : 0;
  const opposingCount = sideWanted === 'BUY' ? counts.sell : sideWanted === 'SELL' ? counts.buy : 0;
  const directionalCount = counts.buy + counts.sell;

  const gates: string[] = [];
  let gateFailed = false;

  if (!sideWanted) {
    gateFailed = true;
    gates.push(
      `Composite score ${score.toFixed(1)} is below the ±${ENTRY_THRESHOLD} action threshold.`
    );
  }
  if (sideWanted) {
    if (supportingCount < MIN_AGREEING || directionalCount < MIN_DIRECTIONAL) {
      gateFailed = true;
      gates.push(
        `Only ${supportingCount} actionable ${sideWanted} strateg${supportingCount === 1 ? 'y' : 'ies'} (${directionalCount} directional total) — need at least ${MIN_AGREEING} agreeing and ${MIN_DIRECTIONAL} directional.`
      );
    }
    if (conflictRatio >= MAX_CONFLICT_RATIO) {
      gateFailed = true;
      gates.push(
        `Bullish and bearish evidence conflict heavily (weighted conflict ratio ${(conflictRatio * 100).toFixed(0)}% ≥ ${(MAX_CONFLICT_RATIO * 100).toFixed(0)}%).`
      );
    }
    if (structureDir !== 0 && structureDir !== sideSign && Math.abs(structureScore) >= 45) {
      gateFailed = true;
      gates.push(
        `Market structure on ${timeframe} is strongly ${structure.signal} (${structure.trend}, confidence ${structure.confidence}%) — opposing a ${sideWanted} call.`
      );
    }
    if (timeframeAvailable && alignmentScore * sideSign <= -25) {
      gateFailed = true;
      gates.push(
        `Multi-timeframe alignment (${alignmentScore >= 0 ? '+' : ''}${alignmentScore.toFixed(1)}) strongly opposes a ${sideWanted} call.`
      );
    }
  }

  if (composite.dataStatus === 'UNAVAILABLE') {
    gateFailed = true;
    gates.push(
      `Required timeframe data is unavailable or unverified${composite.missingTimeframes.length ? ` (${composite.missingTimeframes.join(', ')})` : ''} — BUY/SELL is withheld until all required series are valid.`
    );
  }
  let signal: OverallSignalAction = !gateFailed && sideWanted ? sideWanted : 'WAIT';
  let actionable = signal === 'BUY' || signal === 'SELL';

  // --- 5. Support / conflict / neutral lists -----------------------------
  let supporting: OverallStrategyResult[];
  let conflicting: OverallStrategyResult[];
  if (signal === 'BUY') {
    supporting = buyItems;
    conflicting = sellItems;
  } else if (signal === 'SELL') {
    supporting = sellItems;
    conflicting = buyItems;
  } else {
    supporting = neutralItems;
    conflicting = [...buyItems, ...sellItems];
  }

  // --- 6. Confidence with explicit calculation parts ---------------------
  const parts: OverallConfidencePart[] = [];
  let confidence: number;
  if (actionable) {
    const dir = signal === 'BUY' ? 1 : -1;
    const dominance = directionalWeight > 0 ? Math.abs(buyWeighted - sellWeighted) / directionalWeight : 0;
    const agreementPoints = Math.round(dominance * 30 + Math.min(20, supportingCount * 2));
    parts.push({
      label: 'Strategy consensus',
      points: agreementPoints,
      detail: `${supportingCount} actionable ${signal} strategies, weighted dominance ${(dominance * 100).toFixed(0)}% vs ${opposingCount} opposing.`,
    });
    const structurePoints =
      structureDir === dir
        ? Math.round((structure.confidence / 100) * 15)
        : structureDir === 0
          ? 6
          : 0;
    parts.push({
      label: 'Market structure',
      points: structurePoints,
      detail:
        structureDir === dir
          ? `${timeframe} structure agrees (${structure.trend}, ${structure.confidence}% confidence).`
          : structureDir === 0
            ? `${timeframe} structure is neutral.`
            : `${timeframe} structure opposes ${signal} — no points added.`,
    });
    const mtfPoints = timeframeAvailable
      ? Math.round(clamp((alignmentScore * dir) / 100, 0, 1) * 20)
      : 0;
    parts.push({
      label: 'Multi-timeframe confirmation',
      points: mtfPoints,
      detail: timeframeAvailable
        ? `Weighted alignment ${alignmentScore >= 0 ? '+' : ''}${alignmentScore.toFixed(1)} across ${tfAnalyses.length} timeframes.`
        : 'Multi-timeframe candles were unavailable — no points added.',
    });
    const conflictPoints = -Math.round(conflictRatio * 30);
    parts.push({
      label: 'Conflict penalty',
      points: conflictPoints,
      detail: `Weighted opposing evidence ${(conflictRatio * 100).toFixed(0)}% of directional votes.`,
    });
    const raw = parts.reduce((s, p) => s + p.points, 0);
    confidence = clamp(Math.round(raw), 0, 95);
  } else {
    const dominance = directionalWeight > 0 ? Math.abs(buyWeighted - sellWeighted) / directionalWeight : 0;
    parts.push({
      label: 'Stand-aside base',
      points: 40,
      detail: 'Baseline confidence for a WAIT verdict when a trade is not confirmed.',
    });
    parts.push({
      label: 'Strategy disagreement',
      points: Math.round((1 - dominance) * 20),
      detail:
        directionalCount === 0
          ? 'No directional votes were cast by any strategy.'
          : `${(dominance * 100).toFixed(0)}% weighted dominance; ${supportingCount} vs ${opposingCount} opposing directional weight.`,
    });
    parts.push({
      label: 'Conflicting evidence',
      points: Math.round(conflictRatio * 15),
      detail: `Weighted conflict ratio ${(conflictRatio * 100).toFixed(0)}% between BUY and SELL strategies.`,
    });
    parts.push({
      label: 'Timeframe divergence',
      points: timeframeAvailable
        ? Math.round((1 - Math.abs(alignmentScore) / 100) * 10)
        : 5,
      detail: timeframeAvailable
        ? `Timeframe alignment ${alignmentScore >= 0 ? '+' : ''}${alignmentScore.toFixed(1)} — ${(1 - Math.abs(alignmentScore) / 100 >= 0.5) ? 'divergent/mixed' : 'clustered'}.`
        : 'Timeframe data unavailable adds uncertainty.',
    });
    confidence = clamp(parts.reduce((s, p) => s + p.points, 0), 0, 75);
  }
  const confidenceExplanation = `Confidence ${confidence}% = ${parts
    .map((p) => `${p.label} ${p.points >= 0 ? '+' : ''}${p.points}`)
    .join(' ')} (clamped 0–95, WAIT capped at 75).`;

  // --- 7. Timeframe rows and agreement ----------------------------------
  const timeframeRows: OverallTimeframeRow[] = tfAnalyses.map((a) => ({
    ...toTimeframeRow(a, signal),
    source: tfProvenance[a.timeframe]?.valid ? tfProvenance[a.timeframe]?.source : 'UNAVAILABLE',
    isLive: tfProvenance[a.timeframe]?.isLive === true,
    latestCandleAt: tfProvenance[a.timeframe]?.latestCandleAt ?? null,
    provider: tfProvenance[a.timeframe]?.provider ?? null,
  }));
  const agrees = timeframeRows.filter((r) => r.stance === 'agrees');
  const conflicts = timeframeRows.filter((r) => r.stance === 'conflicts');
  const neutralTf = timeframeRows.filter((r) => r.stance === 'neutral');
  const timeframeConflicts = conflicts.map(
    (r) => `${r.timeframe}: ${r.signal} (${r.confidence}% confidence, ${r.condition}) opposes the overall ${signal}`
  );
  let timeframeAgreement: string;
  if (!timeframeAvailable) {
    timeframeAgreement = `Multi-timeframe confirmation unavailable: only ${tfAnalyses.length} timeframe${
      tfAnalyses.length === 1 ? '' : 's'
    } analysed (need at least 3).`;
  } else if (signal === 'BUY' || signal === 'SELL') {
    timeframeAgreement = `${agrees.length} of ${timeframeRows.length} timeframes agree with ${signal}, ${conflicts.length} conflict${
      conflicts.length ? ' (' + conflicts.map((r) => r.timeframe).join(', ') + ')' : ''
    }, ${neutralTf.length} neutral.`;
  } else {
    timeframeAgreement = `Overall WAIT: ${agrees.length} timeframe${agrees.length === 1 ? '' : 's'} neutral/non-directional, ${conflicts.length} directional timeframe${
      conflicts.length === 1 ? '' : 's'
    } (${conflicts.length ? conflicts.map((r) => `${r.timeframe} ${r.signal}`).join(', ') : 'none'}) create opposing evidence.`;
  }

  // --- 8. Consensus trade levels only when actionable --------------------
  let levels = actionable && (signal === 'BUY' || signal === 'SELL') ? consensusLevels(signal, supporting) : null;
  if (actionable && (signal === 'BUY' || signal === 'SELL')) {
    const validation = validateTradeLevels(signal, levels
      ? { entry: levels.entry, stopLoss: levels.stopLoss, tp1: levels.tp1, tp2: levels.tp2, tp3: levels.tp3, riskReward: levels.riskReward }
      : null);
    if (!validation.valid) {
      gateFailed = true;
      gates.push(`Directional levels failed validation: ${validation.errors.join('; ')}.`);
      signal = 'WAIT';
      actionable = false;
      levels = null;
    }
  }
  const levelSources = levels ? [...levels.sourceStrategies] : [];

  // --- 9. Reasons for the final decision --------------------------------
  const reasonLines: string[] = [];
  reasonLines.push(
    `Weighted strategy vote: BUY ${buyWeighted.toFixed(1)} pts vs SELL ${sellWeighted.toFixed(1)} pts across ${results.length} evaluated strategies (${counts.buy} BUY, ${counts.sell} SELL, ${counts.wait} WAIT, ${counts.consolidation} CONSOLIDATION, ${counts.noSetup + counts.invalid} NO SETUP/invalid excluded).`
  );
  reasonLines.push(
    `${timeframe} market structure: ${structure.signal} (${structure.trend}; ADX ${structure.adx ?? 'n/a'}, RSI ${structure.rsi ?? 'n/a'}) — ${structure.condition}.`
  );
  reasonLines.push(
    timeframeAvailable
      ? `Multi-timeframe confirmation: ${agrees.length}/${timeframeRows.length} agree, ${conflicts.length} conflict, alignment ${alignmentScore >= 0 ? '+' : ''}${alignmentScore.toFixed(1)}.`
      : timeframeAgreement
  );
  reasonLines.push(
    `Composite score ${score.toFixed(1)} (strategy ${strategyComponent.toFixed(1)} + structure ${structureComponent.toFixed(1)} + timeframe ${mtfComponent.toFixed(1)} − conflict penalty ${Math.abs(conflictPenalty).toFixed(1)}) → ${signal}.`
  );
  if (actionable) {
    reasonLines.push(
      conflictRatio > 0
        ? `${conflicting.length} opposing strateg${conflicting.length === 1 ? 'y remains' : 'ies remain'} (${(conflictRatio * 100).toFixed(0)}% weighted conflict) but consensus and confirmation pass the gates.`
        : 'No opposing actionable strategies — directional evidence is one-sided.'
    );
    if (levels) {
      reasonLines.push(
        `Levels are the weighted consensus of ${supporting.filter((s) => levels.sourceStrategies.includes(`#${s.number} ${s.shortName}`)).length} supporting strategies' own entry, stop and target calculations (target consensus ${levels.riskReward.toFixed(2)}R).`
      );
    } else {
      reasonLines.push(
        'No chart trade levels are plotted because fewer than two supporting strategies provided coherent entry/stop/target values.'
      );
    }
  } else {
    for (const g of gates) reasonLines.push(g);
    if (conflicts.length > 0) {
      reasonLines.push(
        `Timeframe disagreements: ${conflicts.map((r) => `${r.timeframe} ${r.signal}`).join(', ')} — awaiting alignment before a directional call.`
      );
    }
  }
  if (!base.liveReady && base.demoNotice) reasonLines.push(base.demoNotice);

  return {
    ...base,
    valid: true,
    signal,
    actionable,
    confidence,
    confidenceExplanation,
    confidenceParts: parts,
    blockReason: null,
    score,
    counts,
    strategies: results,
    supporting,
    conflicting,
    neutral: neutralItems,
    marketCondition: structure.condition || 'Unknown',
    structure,
    scoreParts: {
      strategyComponent: Number(strategyComponent.toFixed(2)),
      structureComponent: Number(structureComponent.toFixed(2)),
      mtfComponent: Number(mtfComponent.toFixed(2)),
      conflictPenalty: Number(conflictPenalty.toFixed(2)),
      buyWeighted: Number(buyWeighted.toFixed(2)),
      sellWeighted: Number(sellWeighted.toFixed(2)),
      conflictRatio: Number(conflictRatio.toFixed(3)),
    },
    timeframeRows,
    timeframeAvailable,
    timeframeAgreement,
    timeframeConflicts,
    reasons: reasonLines,
    levels,
    levelSources,
    provenance: composite,
    strategyProvenance: base.strategyProvenance,
  };
}
