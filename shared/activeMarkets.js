// Single source of truth for the active trading markets.
//
// RM Trading AI Analyst intentionally focuses on exactly three instruments:
// EUR/USD, GBP/USD and XAU/USD (Gold). The wider static catalogue in
// shared/pairs.js is preserved for future extensibility, but every active UI
// selector and server API is restricted through the helpers below.

import { getPair } from './pairs.js';

export const ACTIVE_MARKETS = Object.freeze([
  Object.freeze({
    symbol: 'EUR/USD',
    displayName: 'EUR/USD',
    name: 'Euro / US Dollar',
    shortName: 'Euro',
    category: 'major',
    categoryLabel: 'Major Forex',
    market: 'forex',
    twelveDataSymbol: 'EUR/USD',
    exchange: null,
  }),
  Object.freeze({
    symbol: 'GBP/USD',
    displayName: 'GBP/USD',
    name: 'British Pound / US Dollar',
    shortName: 'British Pound',
    category: 'major',
    categoryLabel: 'Major Forex',
    market: 'forex',
    twelveDataSymbol: 'GBP/USD',
    exchange: null,
  }),
  Object.freeze({
    symbol: 'XAU/USD',
    displayName: 'XAU/USD',
    name: 'Gold / US Dollar',
    shortName: 'Gold',
    category: 'metal',
    categoryLabel: 'Metals',
    market: 'forex',
    twelveDataSymbol: 'XAU/USD',
    exchange: null,
  }),
]);

export const ACTIVE_SYMBOLS = Object.freeze(ACTIVE_MARKETS.map((m) => m.symbol));

const ACTIVE_MAP = new Map(ACTIVE_MARKETS.map((m) => [m.symbol, m]));

export function normalizeSymbol(symbol) {
  return String(symbol || '')
    .toUpperCase()
    .trim()
    .replace(/\s+/g, '');
}

export function isActiveSymbol(symbol) {
  return ACTIVE_MAP.has(normalizeSymbol(symbol));
}

export function getActiveMarket(symbol) {
  return ACTIVE_MAP.get(normalizeSymbol(symbol)) || null;
}

export function getActivePair(symbol) {
  const market = getActiveMarket(symbol);
  if (!market) return null;
  const pair = getPair(market.symbol);
  if (!pair) return null;
  return {
    ...pair,
    displayName: market.displayName,
    shortName: market.shortName,
    categoryLabel: market.categoryLabel,
    providerSymbol: market.twelveDataSymbol,
  };
}

export function restrictToActiveMarkets(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((item) => isActiveSymbol(item?.symbol));
}

export const ACTIVE_CATEGORIES = Object.freeze([
  Object.freeze({ id: 'major', label: 'Major Forex', market: 'forex' }),
  Object.freeze({ id: 'metal', label: 'Metals', market: 'forex' }),
]);

export function activeCategoriesFrom(list) {
  const counts = new Map();
  for (const item of restrictToActiveMarkets(list)) {
    const id = item.category || getActiveMarket(item.symbol)?.category || 'major';
    counts.set(id, (counts.get(id) || 0) + 1);
  }
  return ACTIVE_CATEGORIES.filter((c) => counts.has(c.id)).map((c) => ({
    ...c,
    count: counts.get(c.id) || 0,
  }));
}
