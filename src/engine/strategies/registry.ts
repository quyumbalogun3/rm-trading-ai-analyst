// Strategy registry — the 30 independent strategy definitions.
// Ordering is by strategy number (1..30). Each engine lives in its own module
// and carries its own indicator calculations and rule logic.

import type { StrategyCategory, StrategyDefinition } from '../types';
import { TREND_STRATEGIES } from './trend';
import { OSCILLATOR_STRATEGIES } from './oscillator';
import { BREAKOUT_STRATEGIES } from './breakout';
import { VOLUME_STRATEGIES } from './volume';

export const STRATEGIES: StrategyDefinition[] = [
  ...TREND_STRATEGIES,
  ...OSCILLATOR_STRATEGIES,
  ...BREAKOUT_STRATEGIES,
  ...VOLUME_STRATEGIES,
].sort((a, b) => a.number - b.number);

export const STRATEGY_CATEGORIES: StrategyCategory[] = ['Trend', 'Oscillator', 'Breakout', 'Volume'];

export function getStrategyById(id: string): StrategyDefinition | undefined {
  return STRATEGIES.find((s) => s.id === id);
}

export function getStrategyByNumber(num: number): StrategyDefinition | undefined {
  return STRATEGIES.find((s) => s.number === num);
}
