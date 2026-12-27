// Regression coverage for the shared final-decision contract used by Single
// Strategy, Combine 5 Strategies and Overall Pair Signal on all three active
// markets. Confirmed BUY/SELL decisions may expose Entry/SL/TP1-3 only when
// every level and the risk/reward are complete and geometrically coherent;
// everything else is WAIT with no trade levels.

import { describe, expect, it } from 'vitest';
import { ACTIVE_MARKETS } from '../../shared/activeMarkets.js';
import { generateDemoCandles } from '../../server/demoMarket.js';
import { STRATEGIES } from './strategies/registry';
import { runStrategy } from './analysis';
import { buildStrategyAnnotations } from './annotations';
import { analyzeFiveStrategies } from './combine';
import {
  isValidDecisionLevels,
  normalizeFinalDecision,
  resolveCombinedDecision,
  resolveStrategyDecision,
} from './decision';
import type { Candle, StrategySetup } from './types';

const buyLevels = { entry: 1.1, stopLoss: 1.095, tp1: 1.105, tp2: 1.11, tp3: 1.115 };
const sellLevels = { entry: 1.1, stopLoss: 1.105, tp1: 1.095, tp2: 1.09, tp3: 1.085 };

function setup(overrides: Partial<StrategySetup>): StrategySetup {
  return {
    action: 'BUY',
    actionable: true,
    direction: 'long',
    condition: 'confirmed',
    confidence: 80,
    entry: 1.1,
    stopLoss: 1.095,
    takeProfit: 1.115,
    riskReward: 3,
    reasons: ['Trend and momentum agree'],
    trigger: null,
    ...overrides,
  } as StrategySetup;
}

describe('final decision contract', () => {
  it('maps every engine state into the public BUY / SELL / WAIT vocabulary', () => {
    expect(normalizeFinalDecision('BUY')).toBe('BUY');
    expect(normalizeFinalDecision('SELL')).toBe('SELL');
    expect(normalizeFinalDecision('WAIT')).toBe('WAIT');
    expect(normalizeFinalDecision('CONSOLIDATION')).toBe('WAIT');
    expect(normalizeFinalDecision('NO SETUP')).toBe('WAIT');
  });

  it('shows valid BUY levels and rejects contradictory SELL/WAIT levels', () => {
    const buy = resolveStrategyDecision(setup({ action: 'BUY' }), buyLevels);
    expect(buy.decision).toBe('BUY');
    expect(buy.levels).toEqual({ ...buyLevels, riskReward: 3 });

    const sell = resolveStrategyDecision(
      setup({ action: 'SELL', direction: 'short', entry: 1.1, stopLoss: 1.105, takeProfit: 1.085 }),
      sellLevels
    );
    expect(sell.decision).toBe('SELL');
    expect(sell.levels).toEqual({ ...sellLevels, riskReward: 3 });

    const wrongSide = resolveStrategyDecision(setup({ action: 'SELL', direction: 'short' }), buyLevels);
    expect(wrongSide.decision).toBe('WAIT');
    expect(wrongSide.levels).toBeNull();

    const wait = resolveStrategyDecision(setup({ action: 'CONSOLIDATION', actionable: false }), buyLevels);
    expect(wait.decision).toBe('WAIT');
    expect(wait.levels).toBeNull();
    expect(wait.waitReason).toContain('No Entry, Stop Loss or Take Profit levels');
  });

  it('withholds levels when any price or risk/reward is missing and gates combined output', () => {
    expect(isValidDecisionLevels('BUY', { ...buyLevels, tp3: null }, 3)).toBe(false);
    expect(isValidDecisionLevels('BUY', { ...buyLevels, tp2: 1.104 }, 3)).toBe(false);
    expect(isValidDecisionLevels('SELL', { ...sellLevels, stopLoss: 1.099 }, 3)).toBe(false);
    expect(isValidDecisionLevels('BUY', buyLevels, null)).toBe(false);

    expect(resolveCombinedDecision('BUY', buyLevels, 3, true).levels).toEqual({ ...buyLevels, riskReward: 3 });
    expect(resolveCombinedDecision('BUY', buyLevels, 3, false)).toEqual({ decision: 'WAIT', levels: null });
    expect(resolveCombinedDecision('NO SETUP', buyLevels, 3, true)).toEqual({ decision: 'WAIT', levels: null });
  });
});

describe.each(ACTIVE_MARKETS.map((m) => [m.symbol]))('three-market decision handling: %s', (symbol) => {
  const candles = (generateDemoCandles(symbol, 'H1', 260) as { candles: Candle[] }).candles;

  it('runs all 30 strategies with strict BUY/SELL/WAIT output, evidence and gated levels', () => {
    expect(STRATEGIES).toHaveLength(30);
    for (const strategy of STRATEGIES) {
      const run = runStrategy(strategy, candles);
      const annotations = buildStrategyAnnotations(strategy, candles, run, { timeframe: 'H1' });
      const view = resolveStrategyDecision(run.setup, annotations.levels);
      expect(['BUY', 'SELL', 'WAIT']).toContain(view.decision);
      expect(run.setup.reasons.length).toBeGreaterThan(0);
      expect(run.setup.confidence).toBeGreaterThanOrEqual(0);
      if (view.decision === 'WAIT') {
        expect(view.levels).toBeNull();
        expect(view.waitReason).toBeTruthy();
      } else {
        expect(view.levels).not.toBeNull();
        expect(isValidDecisionLevels(view.decision, view.levels, view.levels?.riskReward)).toBe(true);
        expect(view.decision).toBe(normalizeFinalDecision(run.setup.action));
      }
    }
  });

  it('runs the five-strategy combination engine with a gated final decision and per-strategy results', () => {
    const combined = analyzeFiveStrategies(STRATEGIES.slice(0, 5), candles, { timeframe: 'H1' });
    expect(combined.items).toHaveLength(5);
    expect(['BUY', 'SELL', 'WAIT']).toContain(normalizeFinalDecision(combined.overall.action));
    const final = resolveCombinedDecision(
      combined.overall.action,
      combined.overall,
      combined.overall.riskReward,
      combined.overall.signal && !combined.blocked
    );
    expect(['BUY', 'SELL', 'WAIT']).toContain(final.decision);
    if (final.decision === 'WAIT') {
      expect(final.levels).toBeNull();
    } else {
      expect(isValidDecisionLevels(final.decision, final.levels, final.levels?.riskReward)).toBe(true);
    }
    for (const item of combined.items) {
      const raw = normalizeFinalDecision(item.vote);
      const individual = resolveStrategyDecision(item.run?.setup, item.annotations?.levels ?? null);
      expect(['BUY', 'SELL', 'WAIT']).toContain(raw);
      expect(['BUY', 'SELL', 'WAIT']).toContain(individual.decision);
      if (individual.decision === 'WAIT') expect(individual.levels).toBeNull();
    }
  });
});
