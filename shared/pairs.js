// Shared forex instrument universe (used by both the browser client and the Node API).
// demoBase is ONLY a shape reference for deterministic demo candle generation.
// It is never a live quote and is always labelled as demo data in the UI.

export const PAIRS = [
  // ---------------------------- MAJORS ----------------------------
  { symbol: 'EUR/USD', base: 'EUR', quote: 'USD', group: 'major', digits: 5, pipSize: 0.0001, demoBase: 1.0850, name: 'Euro / US Dollar' },
  { symbol: 'GBP/USD', base: 'GBP', quote: 'USD', group: 'major', digits: 5, pipSize: 0.0001, demoBase: 1.2704, name: 'British Pound / US Dollar' },
  { symbol: 'USD/JPY', base: 'USD', quote: 'JPY', group: 'major', digits: 3, pipSize: 0.01, demoBase: 156.24, name: 'US Dollar / Japanese Yen' },
  { symbol: 'AUD/USD', base: 'AUD', quote: 'USD', group: 'major', digits: 5, pipSize: 0.0001, demoBase: 0.6648, name: 'Australian Dollar / US Dollar' },
  { symbol: 'USD/CAD', base: 'USD', quote: 'CAD', group: 'major', digits: 5, pipSize: 0.0001, demoBase: 1.3652, name: 'US Dollar / Canadian Dollar' },
  { symbol: 'NZD/USD', base: 'NZD', quote: 'USD', group: 'major', digits: 5, pipSize: 0.0001, demoBase: 0.6095, name: 'New Zealand Dollar / US Dollar' },
  { symbol: 'USD/CHF', base: 'USD', quote: 'CHF', group: 'major', digits: 5, pipSize: 0.0001, demoBase: 0.8848, name: 'US Dollar / Swiss Franc' },

  // ---------------------------- MINORS ----------------------------
  { symbol: 'EUR/GBP', base: 'EUR', quote: 'GBP', group: 'minor', digits: 5, pipSize: 0.0001, demoBase: 0.8541, name: 'Euro / British Pound' },
  { symbol: 'EUR/JPY', base: 'EUR', quote: 'JPY', group: 'minor', digits: 3, pipSize: 0.01, demoBase: 169.52, name: 'Euro / Japanese Yen' },
  { symbol: 'GBP/JPY', base: 'GBP', quote: 'JPY', group: 'minor', digits: 3, pipSize: 0.01, demoBase: 198.47, name: 'British Pound / Japanese Yen' },
  { symbol: 'EUR/CHF', base: 'EUR', quote: 'CHF', group: 'minor', digits: 5, pipSize: 0.0001, demoBase: 0.9601, name: 'Euro / Swiss Franc' },
  { symbol: 'GBP/CHF', base: 'GBP', quote: 'CHF', group: 'minor', digits: 5, pipSize: 0.0001, demoBase: 1.1241, name: 'British Pound / Swiss Franc' },
  { symbol: 'AUD/JPY', base: 'AUD', quote: 'JPY', group: 'minor', digits: 3, pipSize: 0.01, demoBase: 103.86, name: 'Australian Dollar / Japanese Yen' },
  { symbol: 'CAD/JPY', base: 'CAD', quote: 'JPY', group: 'minor', digits: 3, pipSize: 0.01, demoBase: 114.42, name: 'Canadian Dollar / Japanese Yen' },
  { symbol: 'CHF/JPY', base: 'CHF', quote: 'JPY', group: 'minor', digits: 3, pipSize: 0.01, demoBase: 176.58, name: 'Swiss Franc / Japanese Yen' },
  { symbol: 'NZD/JPY', base: 'NZD', quote: 'JPY', group: 'minor', digits: 3, pipSize: 0.01, demoBase: 95.23, name: 'New Zealand Dollar / Japanese Yen' },
  { symbol: 'EUR/AUD', base: 'EUR', quote: 'AUD', group: 'minor', digits: 5, pipSize: 0.0001, demoBase: 1.6321, name: 'Euro / Australian Dollar' },
  { symbol: 'GBP/AUD', base: 'GBP', quote: 'AUD', group: 'minor', digits: 5, pipSize: 0.0001, demoBase: 1.9114, name: 'British Pound / Australian Dollar' },
  { symbol: 'AUD/NZD', base: 'AUD', quote: 'NZD', group: 'minor', digits: 5, pipSize: 0.0001, demoBase: 1.0912, name: 'Australian Dollar / New Zealand Dollar' },
  { symbol: 'EUR/CAD', base: 'EUR', quote: 'CAD', group: 'minor', digits: 5, pipSize: 0.0001, demoBase: 1.4813, name: 'Euro / Canadian Dollar' },

  // ---------------------------- EXOTICS ---------------------------
  { symbol: 'USD/TRY', base: 'USD', quote: 'TRY', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 32.45, name: 'US Dollar / Turkish Lira' },
  { symbol: 'USD/ZAR', base: 'USD', quote: 'ZAR', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 18.42, name: 'US Dollar / South African Rand' },
  { symbol: 'USD/MXN', base: 'USD', quote: 'MXN', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 17.15, name: 'US Dollar / Mexican Peso' },
  { symbol: 'USD/SEK', base: 'USD', quote: 'SEK', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 10.42, name: 'US Dollar / Swedish Krona' },
  { symbol: 'USD/NOK', base: 'USD', quote: 'NOK', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 10.68, name: 'US Dollar / Norwegian Krone' },
  { symbol: 'USD/SGD', base: 'USD', quote: 'SGD', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 1.3482, name: 'US Dollar / Singapore Dollar' },
  { symbol: 'USD/PLN', base: 'USD', quote: 'PLN', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 3.9850, name: 'US Dollar / Polish Zloty' },
  { symbol: 'EUR/TRY', base: 'EUR', quote: 'TRY', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 35.21, name: 'Euro / Turkish Lira' },
  { symbol: 'GBP/ZAR', base: 'GBP', quote: 'ZAR', group: 'exotic', digits: 4, pipSize: 0.0001, demoBase: 23.41, name: 'British Pound / South African Rand' },

  // ---------------------------- CRYPTO ----------------------------
  // Deterministic demo series only — never live crypto quotes.
  { symbol: 'BTC/USD', base: 'BTC', quote: 'USD', group: 'crypto', digits: 2, pipSize: 1, demoBase: 67500, name: 'Bitcoin / US Dollar' },
  { symbol: 'ETH/USD', base: 'ETH', quote: 'USD', group: 'crypto', digits: 2, pipSize: 1, demoBase: 3520, name: 'Ethereum / US Dollar' },
  { symbol: 'SOL/USD', base: 'SOL', quote: 'USD', group: 'crypto', digits: 2, pipSize: 0.1, demoBase: 168.4, name: 'Solana / US Dollar' },
  { symbol: 'XRP/USD', base: 'XRP', quote: 'USD', group: 'crypto', digits: 4, pipSize: 0.01, demoBase: 0.6124, name: 'XRP / US Dollar' },
  { symbol: 'BNB/USD', base: 'BNB', quote: 'USD', group: 'crypto', digits: 2, pipSize: 1, demoBase: 585.2, name: 'BNB / US Dollar' },
  { symbol: 'DOGE/USD', base: 'DOGE', quote: 'USD', group: 'crypto', digits: 4, pipSize: 0.01, demoBase: 0.1487, name: 'Dogecoin / US Dollar' },
  { symbol: 'ADA/USD', base: 'ADA', quote: 'USD', group: 'crypto', digits: 4, pipSize: 0.01, demoBase: 0.4512, name: 'Cardano / US Dollar' },
  { symbol: 'AVAX/USD', base: 'AVAX', quote: 'USD', group: 'crypto', digits: 2, pipSize: 0.1, demoBase: 36.25, name: 'Avalanche / US Dollar' },
];

export const MAJOR_SYMBOLS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD', 'NZD/USD'];
export const FEATURED_SYMBOLS = MAJOR_SYMBOLS;
export const CRYPTO_SYMBOLS = ['BTC/USD', 'ETH/USD', 'SOL/USD', 'XRP/USD', 'BNB/USD', 'DOGE/USD', 'ADA/USD', 'AVAX/USD'];
export const GROUP_LABELS = { major: 'Major Pairs', minor: 'Minor Pairs', exotic: 'Exotic Pairs', crypto: 'Crypto Pairs' };

export function getPair(symbol) {
  return PAIRS.find((p) => p.symbol === symbol) || null;
}

export function getPairsByGroup(group) {
  return PAIRS.filter((p) => p.group === group);
}
