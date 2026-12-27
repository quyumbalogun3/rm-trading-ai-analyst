// RM OVERALL TRADE DECISION.
//
// Converts the weighted Overall Pair Signal into one explicit, safety-gated
// decision. BUY and SELL are only allowed when the signal is actionable, the
// data is usable, and every displayed level passes directional validation:
//   BUY : SL < Entry < TP1 < TP2 < TP3
//   SELL: SL > Entry > TP1 > TP2 > TP3
// WAIT is the safe default and never invents entry/SL/TP levels.

import type { OverallPairSignal } from './overallSignal';
import type { CandleProvenance, DataSource } from './provenance';

export type TradeDecisionAction = 'BUY' | 'SELL' | 'WAIT';

export interface ValidatedTradeLevels {
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
}

export interface LevelValidation {
  valid: boolean;
  errors: string[];
}

export interface TradeDecision {
  action: TradeDecisionAction;
  signalAction: TradeDecisionAction;
  dataStatus: DataSource;
  liveReady: boolean;
  demoOrUnavailable: boolean;
  symbol: string;
  exchange: string | null;
  timeframe: string;
  latestCandleAt: string | null;
  provider: string | null;
  confidence: number;
  marketCondition: string;
  levels: ValidatedTradeLevels | null;
  levelErrors: string[];
  supportingStrategies: string[];
  conflictingStrategies: string[];
  explanation: string[];
  missingConfirmations: string[];
  whatChangesDecision: string[];
  blockReason: string | null;
  strategyProvenance: OverallPairSignal['provenance'];
}

function levelNumbers(signal: OverallPairSignal): ValidatedTradeLevels | null {
  const lv = signal.levels;
  if (!lv) return null;
  return {
    entry: lv.entry,
    stopLoss: lv.stopLoss,
    tp1: lv.tp1,
    tp2: lv.tp2,
    tp3: lv.tp3,
    riskReward: lv.riskReward,
  };
}

export function validateTradeLevels(action: 'BUY' | 'SELL' | 'WAIT', levels: ValidatedTradeLevels | null): LevelValidation {
  if (action === 'WAIT') {
    return levels === null
      ? { valid: true, errors: [] }
      : { valid: false, errors: ['WAIT decisions must not display entry, SL or TP levels'] };
  }
  if (!levels) return { valid: false, errors: ['No calculated consensus levels are available'] };

  const entries: [string, number][] = [
    ['Entry', levels.entry],
    ['Stop Loss', levels.stopLoss],
    ['TP1', levels.tp1],
    ['TP2', levels.tp2],
    ['TP3', levels.tp3],
    ['Risk-to-reward', levels.riskReward],
  ];
  const errors: string[] = [];
  for (const [label, value] of entries) {
    if (!Number.isFinite(value)) errors.push(`${label} is not a finite number`);
  }
  if (errors.length) return { valid: false, errors };

  if (action === 'BUY') {
    if (!(levels.stopLoss < levels.entry)) errors.push('BUY stop loss must be below entry');
    if (!(levels.entry < levels.tp1)) errors.push('BUY TP1 must be above entry');
    if (!(levels.tp1 < levels.tp2)) errors.push('BUY TP2 must be above TP1');
    if (!(levels.tp2 < levels.tp3)) errors.push('BUY TP3 must be above TP2');
  } else {
    if (!(levels.stopLoss > levels.entry)) errors.push('SELL stop loss must be above entry');
    if (!(levels.entry > levels.tp1)) errors.push('SELL TP1 must be below entry');
    if (!(levels.tp1 > levels.tp2)) errors.push('SELL TP2 must be below TP1');
    if (!(levels.tp2 > levels.tp3)) errors.push('SELL TP3 must be below TP2');
  }
  if (!(levels.riskReward > 0)) errors.push('Risk-to-reward must be greater than zero');
  const risk = Math.abs(levels.entry - levels.stopLoss);
  const reward = Math.abs(levels.tp1 - levels.entry);
  if (risk > 0 && reward > 0) {
    const computed = reward / risk;
    if (!Number.isFinite(computed) || Math.abs(computed - levels.riskReward) > Math.max(0.15, computed * 0.25)) {
      errors.push('Displayed risk-to-reward does not match TP1 distance / SL distance');
    }
  }
  return { valid: errors.length === 0, errors };
}

export function buildTradeDecision(signal: OverallPairSignal): TradeDecision {
  const signalAction: TradeDecisionAction = signal.signal;
  const strategyProvenance = signal.strategyProvenance ?? [];
  const timeframes = signal.provenance?.timeframes ?? {};
  const supporting = signal.supportingStrategies?.map((s) => s.name) ?? signal.supportingStrategyNames ?? [];
  const conflicting = signal.conflictingStrategies?.map((s) => s.name) ?? signal.conflictingStrategyNames ?? [];
  const missingConfirmations: string[] = [];
  const whatChangesDecision: string[] = [];
  const levelErrors: string[] = [];

  // --- missing confirmation evidence, always explained for WAIT.
  if (signal.dataStatus === 'UNAVAILABLE') {
    missingConfirmations.push(
      signal.blockReason ??
        `Fresh, validated candle data for every required timeframe (missing: ${signal.provenance?.missingTimeframes?.join(', ') || 'required series'}).`,
    );
  } else if (signal.dataStatus === 'DEMO') {
    missingConfirmations.push(
      `Genuine LIVE Twelve Data candles for all 8 timeframes before treating this as a live recommendation${
        signal.provenance?.note ? ` (${signal.provenance.note})` : ''
      }.`,
    );
  }

  if (signal.valid && signal.signal === 'WAIT') {
    if (signal.blockReason) missingConfirmations.push(signal.blockReason);
    else missingConfirmations.push(`Weighted composite score must clear the directional entry gate of ±${signal.thresholds.entry}.`);
  }
  if (signal.valid && (signal.counts.buy > 0 || signal.counts.sell > 0)) {
    if (signal.scoreParts && signal.scoreParts.conflictRatio > 0.25) {
      missingConfirmations.push(
        `Strategy conflict ratio is ${(signal.scoreParts.conflictRatio * 100).toFixed(0)}% — reduce opposing evidence to 25% or less.`,
      );
    }
  }
  const conflictingTimeframes = (signal.topDown ?? []).filter((row) => row.stance === 'conflicts').map((row) => row.timeframe);
  if (conflictingTimeframes.length) {
    missingConfirmations.push(`Top-down agreement is missing on ${conflictingTimeframes.join(', ')}.`);
  }
  const neutralTimeframes = (signal.topDown ?? []).filter((row) => row.stance === 'neutral').map((row) => row.timeframe);
  if (neutralTimeframes.length && signal.signal === 'WAIT') {
    missingConfirmations.push(`Neutral timeframe confirmation on ${neutralTimeframes.join(', ')}.`);
  }
  const liveCount = (signal.topDown ?? []).filter((row) => row.isLive === true).length;
  if (signal.topDown && signal.topDown.length > 0 && liveCount < signal.topDown.length) {
    missingConfirmations.push(
      `LIVE provenance on all top-down rows (${liveCount}/${signal.topDown.length} currently LIVE).`,
    );
  }

  // --- level validation and final safety gate.
  let levels = levelNumbers(signal);
  let action: TradeDecisionAction = signalAction;
  let blockReason: string | null = signal.blockReason;

  if (!signal.valid || signal.dataStatus === 'UNAVAILABLE') {
    action = 'WAIT';
    levels = null;
    blockReason = signal.blockReason ?? (signal.dataStatus === 'UNAVAILABLE'
      ? 'Validated market data is unavailable across all required timeframes.'
      : 'Analysis is not valid for the current data.');
  } else if (action === 'BUY' || action === 'SELL') {
    const validation = validateTradeLevels(action, levels);
    if (!signal.actionable) {
      action = 'WAIT';
      levels = null;
      blockReason = signal.blockReason ?? 'The combined weighted evidence does not meet the directional entry threshold.';
    } else if (!validation.valid) {
      levelErrors.push(...validation.errors);
      action = 'WAIT';
      levels = null;
      blockReason = `Directional verdict withheld: ${validation.errors.join('; ')}.`;
      missingConfirmations.push('Validated consensus Entry, Stop Loss and TP1–TP3 levels.');
    }
  } else {
    levels = null;
  }

  // --- what price action / evidence would change WAIT.
  if (action === 'WAIT') {
    whatChangesDecision.push(
      `A fresh weighted composite score moving beyond the ±${signal.thresholds.entry} gate with fewer opposing strategy votes.`,
    );
    if (conflictingTimeframes.length) {
      whatChangesDecision.push(`Confirmation on ${conflictingTimeframes.join(', ')} aligning with the higher-timeframe trend.`);
    } else {
      whatChangesDecision.push('Higher-timeframe trend and structure confirmation aligning with the majority directional evidence.');
    }
    whatChangesDecision.push(
      'At least two coherent supporting strategy setups producing validated Entry, Stop Loss and TP1–TP3 levels.',
    );
    if (signal.dataStatus !== 'LIVE') {
      whatChangesDecision.push('Verified LIVE candles for all required timeframes (currently labelled ' + signal.dataStatus + ').');
    }
  }

  const explanation: string[] = [];
  if (action === 'BUY' || action === 'SELL') {
    explanation.push(
      `${action} selected from the weighted consensus of ${signal.strategies.length} strategies; composite score ${signal.score >= 0 ? '+' : ''}${signal.score.toFixed(1)} clears the ±${signal.thresholds.entry} gate.`,
    );
  } else if (blockReason) {
    explanation.push(`WAIT: ${blockReason}`);
  } else {
    explanation.push('WAIT: weighted evidence, structure and timeframe confirmation do not support a safe BUY or SELL.');
  }
  for (const reason of signal.reasons.slice(0, 6)) explanation.push(reason);
  if (supporting.length) explanation.push(`Supporting strategies: ${supporting.slice(0, 8).join(', ')}${supporting.length > 8 ? ` +${supporting.length - 8} more` : ''}.`);
  if (conflicting.length) explanation.push(`Conflicting strategies: ${conflicting.slice(0, 8).join(', ')}${conflicting.length > 8 ? ` +${conflicting.length - 8} more` : ''}.`);
  if (signal.dataStatus === 'DEMO') explanation.push('Data source is DEMO: this is an illustrative analysis, not a live trading recommendation.');
  if (signal.dataStatus === 'LIVE') explanation.push('All required timeframes carry validated LIVE provenance.');

  return {
    action,
    signalAction,
    dataStatus: signal.dataStatus,
    liveReady: signal.liveReady && signal.dataStatus === 'LIVE',
    demoOrUnavailable: signal.dataStatus !== 'LIVE',
    symbol: signal.symbol,
    exchange: signal.exchange,
    timeframe: signal.timeframe,
    latestCandleAt: signal.provenance?.latestCandleAt ?? signal.provenance?.timeframes?.[signal.timeframe]?.latestCandleAt ?? null,
    provider: signal.provenance?.provider ?? null,
    confidence: signal.confidence,
    marketCondition: signal.marketCondition,
    levels: action === 'WAIT' ? null : levels,
    levelErrors,
    supportingStrategies: supporting,
    conflictingStrategies: conflicting,
    explanation,
    missingConfirmations: action === 'WAIT' || signal.dataStatus !== 'LIVE'
      ? [...new Set(missingConfirmations)]
      : [],
    whatChangesDecision: action === 'WAIT' ? [...new Set(whatChangesDecision)] : [],
    blockReason: action === 'WAIT' ? blockReason : null,
    strategyProvenance,
  };
}

export type { CandleProvenance };
