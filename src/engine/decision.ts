// Final-decision display contract shared by Single Strategy, Combine 5 and
// Overall Pair Signal. The underlying strategy calculations are untouched:
// this module only normalises the final label to BUY / SELL / WAIT and refuses
// to expose trade levels unless a directional setup has complete, coherent and
// validated levels.

import type { Action, ChartLevels, MaybeNum, StrategySetup } from './types';

export type FinalDecision = 'BUY' | 'SELL' | 'WAIT';

export interface DecisionLevels extends ChartLevels {
  riskReward?: MaybeNum;
}

export interface DisplayedLevels {
  entry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
}

export interface StrategyDecisionView {
  decision: FinalDecision;
  levels: DisplayedLevels | null;
  waitReason: string | null;
}

function finite(value: MaybeNum | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Map any engine action to the single public final-decision vocabulary. */
export function normalizeFinalDecision(action: Action | string): FinalDecision {
  return action === 'BUY' || action === 'SELL' ? action : 'WAIT';
}

/**
 * Verify the complete geometric contract for a confirmed directional setup.
 * BUY: SL < Entry < TP1 <= TP2 <= TP3. SELL: SL > Entry > TP1 >= TP2 >= TP3.
 * Every displayed price and the risk-to-reward ratio must be finite/positive.
 */
export function isValidDecisionLevels(
  action: Action | string,
  levels: DecisionLevels | null | undefined,
  riskReward?: MaybeNum
): boolean {
  const direction = normalizeFinalDecision(action);
  if (direction === 'WAIT' || !levels) return false;
  const { entry, stopLoss, tp1, tp2, tp3 } = levels;
  if (![entry, stopLoss, tp1, tp2, tp3].every(finite)) return false;
  if (!entry || !stopLoss || !tp1 || !tp2 || !tp3) return false;
  const rr = riskReward ?? levels.riskReward;
  if (!finite(rr)) return false;
  if (direction === 'BUY') {
    return stopLoss < entry && entry < tp1 && tp1 <= tp2 && tp2 <= tp3;
  }
  return stopLoss > entry && entry > tp1 && tp1 >= tp2 && tp2 >= tp3;
}

/** Extract only complete levels for display; returns null on any invalid value. */
export function confirmedLevels(
  action: Action | string,
  levels: DecisionLevels | null | undefined,
  riskReward?: MaybeNum
): DisplayedLevels | null {
  if (!levels || !isValidDecisionLevels(action, levels, riskReward)) return null;
  const rr = riskReward ?? levels.riskReward;
  return {
    entry: levels.entry as number,
    stopLoss: levels.stopLoss as number,
    tp1: levels.tp1 as number,
    tp2: levels.tp2 as number,
    tp3: levels.tp3 as number,
    riskReward: rr as number,
  };
}

/**
 * Resolve a directional engine action into the public final decision. A BUY or
 * SELL is confirmed only when the strategy says it is actionable and all five
 * levels plus risk/reward pass validation. Anything else becomes WAIT.
 */
export function resolveDirectionalDecision(
  action: Action | string,
  levels: DecisionLevels | null | undefined,
  riskReward: MaybeNum,
  gate = true
): FinalDecision {
  const normalized = normalizeFinalDecision(action);
  if (normalized === 'WAIT' || !gate) return 'WAIT';
  return isValidDecisionLevels(normalized, levels, riskReward) ? normalized : 'WAIT';
}

/** Final decision, displayable levels and a plain-language WAIT explanation. */
export function resolveStrategyDecision(
  setup: StrategySetup | null | undefined,
  levels: ChartLevels | null | undefined
): StrategyDecisionView {
  if (!setup) {
    return {
      decision: 'WAIT',
      levels: null,
      waitReason: 'No strategy result is available for the selected candles yet.',
    };
  }
  const normalized = normalizeFinalDecision(setup.action);
  const display = confirmedLevels(normalized, levels, setup.riskReward);
  const decision = resolveDirectionalDecision(
    normalized,
    levels,
    setup.riskReward,
    setup.actionable
  );
  if (decision !== 'WAIT' && display) {
    return { decision, levels: display, waitReason: null };
  }
  const reason =
    setup.trigger ||
    setup.reasons?.[0] ||
    (normalized === 'WAIT'
      ? 'The strategy conditions are not confirmed on the current candles.'
      : 'Confirmed Entry, Stop Loss and TP1–TP3 levels are not available, so the signal is withheld.');
  return {
    decision: 'WAIT',
    levels: null,
    waitReason: `${reason} No Entry, Stop Loss or Take Profit levels are shown until a valid BUY or SELL is confirmed.`,
  };
}

/** True when a final combined/overall action is allowed to draw trade levels. */
export function resolveCombinedDecision(
  action: Action | string,
  levels: DecisionLevels | null | undefined,
  riskReward: MaybeNum,
  gate: boolean
): { decision: FinalDecision; levels: DisplayedLevels | null } {
  const decision = resolveDirectionalDecision(action, levels, riskReward, gate);
  return {
    decision,
    levels: decision === 'WAIT' ? null : confirmedLevels(decision, levels, riskReward),
  };
}
