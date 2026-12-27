// Shared static instrument universe (used by both the browser client and the Node API).
// demoBase is ONLY a shape reference for deterministic demo candle generation.
// It is never a live quote and is always labelled as demo data in the UI.
//
// Live discovery (Kraken / OKX / CoinGecko) happens server-side in
// server/instruments.js and is merged with this catalogue. This file is the
// always-available built-in fallback so the app still works when providers
// are unreachable.

export const CURRENCY_NAMES = {
  USD: 'US Dollar', EUR: 'Euro', GBP: 'British Pound', JPY: 'Japanese Yen',
  CHF: 'Swiss Franc', AUD: 'Australian Dollar', NZD: 'New Zealand Dollar',
  CAD: 'Canadian Dollar', TRY: 'Turkish Lira', ZAR: 'South African Rand',
  MXN: 'Mexican Peso', SEK: 'Swedish Krona', NOK: 'Norwegian Krone',
  DKK: 'Danish Krone', PLN: 'Polish Zloty', HUF: 'Hungarian Forint',
  CZK: 'Czech Koruna', CNH: 'Chinese Yuan Offshore', HKD: 'Hong Kong Dollar',
  THB: 'Thai Baht', INR: 'Indian Rupee', BRL: 'Brazilian Real',
  ARS: 'Argentine Peso', CLP: 'Chilean Peso', COP: 'Colombian Peso',
  PHP: 'Philippine Peso', IDR: 'Indonesian Rupiah', MYR: 'Malaysian Ringgit',
  KRW: 'South Korean Won', TWD: 'Taiwan Dollar', SAR: 'Saudi Riyal',
  AED: 'UAE Dirham', ILS: 'Israeli Shekel', RON: 'Romanian Leu',
  EGP: 'Egyptian Pound', PKR: 'Pakistani Rupee', NGN: 'Nigerian Naira',
  XAU: 'Gold', XAG: 'Silver', XPT: 'Platinum', XPD: 'Palladium',
};

export const EXCHANGES = [
  { id: 'kraken', name: 'Kraken' },
  { id: 'okx', name: 'OKX' },
];

export const CATEGORY_LABELS = {
  major: 'Forex Majors',
  minor: 'Forex Minors',
  exotic: 'Forex Exotics',
  metal: 'Metals',
  'crypto-major': 'Crypto Majors',
  'crypto-altcoin': 'Altcoins',
  'crypto-smallcap': 'Small Caps',
  'crypto-new': 'New Listings',
};

export const CATALOG_CATEGORIES = [
  { id: 'major', label: 'Forex Majors', market: 'forex', description: 'Most liquid major currency pairs' },
  { id: 'minor', label: 'Forex Minors', market: 'forex', description: 'Cross pairs without the US dollar' },
  { id: 'exotic', label: 'Forex Exotics', market: 'forex', description: 'Emerging-market and smaller currencies' },
  { id: 'metal', label: 'Metals', market: 'forex', description: 'Gold, silver, platinum and palladium' },
  { id: 'crypto-major', label: 'Crypto Majors', market: 'crypto', description: 'Largest cryptocurrencies by market value' },
  { id: 'crypto-altcoin', label: 'Altcoins', market: 'crypto', description: 'Established alternative coins' },
  { id: 'crypto-smallcap', label: 'Small Caps', market: 'crypto', description: 'Lower-cap and high-risk coins' },
  { id: 'crypto-new', label: 'New Listings', market: 'crypto', description: 'Coins recently listed on connected exchanges' },
];

export const GROUP_LABELS = {
  major: 'Forex Majors',
  minor: 'Forex Minors',
  exotic: 'Forex Exotics',
  metal: 'Metals',
  crypto: 'Crypto',
};

export const MAJOR_SYMBOLS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD', 'NZD/USD'];
export const FEATURED_SYMBOLS = MAJOR_SYMBOLS;
export const METAL_SYMBOLS = ['XAU/USD', 'XAG/USD', 'XAU/EUR', 'XAG/EUR', 'XPT/USD', 'XPD/USD'];

// ---------------------------------------------------------------------------
// Forex / metals helpers
// ---------------------------------------------------------------------------

function fx(base, quote, demoBase, options = {}) {
  const baseName = CURRENCY_NAMES[base] || base;
  const quoteName = CURRENCY_NAMES[quote] || quote;
  return {
    symbol: `${base}/${quote}`,
    base,
    quote,
    group: 'major',
    digits: 5,
    pipSize: 0.0001,
    demoBase,
    name: `${baseName} / ${quoteName}`,
    market: 'forex',
    liquidity: 'high',
    ...options,
  };
}

function major(base, quote, demoBase) {
  const digits = quote === 'JPY' ? 3 : 5;
  const pipSize = quote === 'JPY' ? 0.01 : 0.0001;
  return fx(base, quote, demoBase, { group: 'major', category: 'major', digits, pipSize, liquidity: 'high' });
}

function minor(base, quote, value) {
  const digits = quote === 'JPY' ? 3 : 5;
  const pipSize = quote === 'JPY' ? 0.01 : 0.0001;
  return fx(base, quote, value, { group: 'minor', category: 'minor', digits, pipSize, liquidity: 'medium' });
}

function exotic(base, quote, value, digits = 4, pipSize = 0.0001) {
  return fx(base, quote, value, { group: 'exotic', category: 'exotic', digits, pipSize, liquidity: 'low' });
}

function metal(base, quote, value, digits = 2, pipSize = 0.01, liquidity = 'high') {
  const baseName = CURRENCY_NAMES[base] || base;
  const quoteName = CURRENCY_NAMES[quote] || quote;
  return {
    symbol: `${base}/${quote}`,
    base,
    quote,
    group: 'metal',
    category: 'metal',
    digits,
    pipSize,
    demoBase: value,
    name: `${baseName} / ${quoteName}`,
    market: 'forex',
    liquidity,
  };
}

// ---------------------------------------------------------------------------
// Crypto helpers (built-in demo-reference catalogue)
// ---------------------------------------------------------------------------

export function cryptoDigits(price) {
  if (!Number.isFinite(price) || price <= 0) return { digits: 2, pipSize: 0.01 };
  if (price >= 1000) return { digits: 2, pipSize: 1 };
  if (price >= 100) return { digits: 2, pipSize: 0.1 };
  if (price >= 1) return { digits: 2, pipSize: 0.01 };
  if (price >= 0.01) return { digits: 4, pipSize: 0.0001 };
  if (price >= 0.0001) return { digits: 6, pipSize: 0.00001 };
  return { digits: 8, pipSize: 0.00000001 };
}

function crypto(base, name, price, category, override = {}) {
  const d = cryptoDigits(price);
  const liquidity = category === 'crypto-major' ? 'high' : category === 'crypto-altcoin' ? 'medium' : 'low';
  return {
    symbol: `${base}/USD`,
    base,
    quote: 'USD',
    group: 'crypto',
    category,
    digits: d.digits,
    pipSize: d.pipSize,
    demoBase: price,
    name: `${name} / US Dollar`,
    market: 'crypto',
    liquidity,
    ...override,
  };
}

const MAJOR_CRYPTO = [
  ['BTC', 'Bitcoin', 67500, { digits: 2, pipSize: 1 }],
  ['ETH', 'Ethereum', 3520, { digits: 2, pipSize: 1 }],
  ['SOL', 'Solana', 168.4, { digits: 2, pipSize: 0.1 }],
  ['XRP', 'XRP', 0.6124, { digits: 4, pipSize: 0.01 }],
  ['BNB', 'BNB', 585.2, { digits: 2, pipSize: 1 }],
  ['DOGE', 'Dogecoin', 0.1487, { digits: 4, pipSize: 0.01 }],
  ['ADA', 'Cardano', 0.4512, { digits: 4, pipSize: 0.01 }],
  ['AVAX', 'Avalanche', 36.25, { digits: 2, pipSize: 0.1 }],
  ['TRX', 'TRON', 0.1284],
  ['DOT', 'Polkadot', 6.85],
  ['LINK', 'Chainlink', 15.42],
  ['LTC', 'Litecoin', 84.6],
  ['BCH', 'Bitcoin Cash', 412.5],
  ['XLM', 'Stellar', 0.112],
  ['TON', 'Toncoin', 7.25],
  ['SHIB', 'Shiba Inu', 0.0000224],
  ['HBAR', 'Hedera', 0.082],
];

const ALTCOINS = [
  ['UNI', 'Uniswap', 8.2], ['ATOM', 'Cosmos', 7.6], ['XMR', 'Monero', 168],
  ['ETC', 'Ethereum Classic', 25.4], ['FIL', 'Filecoin', 5.2], ['APT', 'Aptos', 8.9],
  ['ARB', 'Arbitrum', 0.92], ['OP', 'Optimism', 2.35], ['NEAR', 'NEAR Protocol', 5.6],
  ['ICP', 'Internet Computer', 11.8], ['INJ', 'Injective', 23.4], ['SUI', 'Sui', 1.48],
  ['SEI', 'Sei', 0.42], ['TIA', 'Celestia', 6.8], ['LDO', 'Lido DAO', 2.1],
  ['AAVE', 'Aave', 98.5], ['MKR', 'Maker', 2450], ['ALGO', 'Algorand', 0.19],
  ['VET', 'VeChain', 0.032], ['FTM', 'Fantom', 0.68], ['RUNE', 'THORChain', 5.4],
  ['GALA', 'Gala', 0.038], ['SAND', 'The Sandbox', 0.34], ['MANA', 'Decentraland', 0.36],
  ['AXS', 'Axie Infinity', 6.2], ['THETA', 'Theta Network', 1.55], ['EOS', 'EOS', 0.78],
  ['NEO', 'Neo', 14.2], ['IOTA', 'IOTA', 0.19], ['ZEC', 'Zcash', 38.5],
  ['DASH', 'Dash', 28.6], ['KAS', 'Kaspa', 0.135], ['RENDER', 'Render', 7.2],
  ['GRT', 'The Graph', 0.21], ['SNX', 'Synthetix', 2.4], ['CRV', 'Curve DAO', 0.42],
  ['COMP', 'Compound', 52.4], ['1INCH', '1inch', 0.32], ['ENJ', 'Enjin Coin', 0.28],
  ['BAT', 'Basic Attention', 0.24], ['ZIL', 'Zilliqa', 0.017], ['QTUM', 'Qtum', 3.1],
  ['CHZ', 'Chiliz', 0.082], ['WLD', 'Worldcoin', 2.1], ['STRK', 'Starknet', 0.55],
  ['ZRO', 'LayerZero', 3.4], ['CAKE', 'PancakeSwap', 2.15], ['CRO', 'Cronos', 0.092],
];

const SMALLCAPS = [
  ['PEPE', 'Pepe', 0.0000098], ['WIF', 'dogwifhat', 2.15], ['BONK', 'Bonk', 0.000026],
  ['FLOKI', 'Floki', 0.00017], ['MEME', 'Memecoin', 0.012], ['ORDI', 'ORDI', 35.2],
  ['SATS', 'SATS', 0.0000004], ['DOGS', 'Dogs', 0.0008], ['NOT', 'Notcoin', 0.012],
  ['TURBO', 'Turbo', 0.006], ['MOG', 'Mog Coin', 0.000002], ['NEIRO', 'Neiro', 0.0012],
  ['PNUT', 'Peanut the Squirrel', 0.35], ['ACT', 'Act I', 0.22], ['HMSTR', 'Hamster Kombat', 0.006],
  ['CATI', 'Catizen', 0.42], ['LISTA', 'Lista DAO', 0.52], ['BB', 'BounceBit', 0.32],
  ['IO', 'io.net', 1.9], ['ZK', 'zkSync', 0.18], ['ID', 'SPACE ID', 0.42],
  ['ALT', 'AltLayer', 0.08], ['BOME', 'BOOK OF MEME', 0.009], ['SCR', 'Scroll', 0.65],
  ['USUAL', 'Usual', 0.28],
];

// ---------------------------------------------------------------------------
// Static instrument list
// ---------------------------------------------------------------------------

const FX_AND_METALS = [
  // ---------------------------- MAJORS ----------------------------
  major('EUR', 'USD', 1.085),
  major('GBP', 'USD', 1.2704),
  major('USD', 'JPY', 156.24),
  major('AUD', 'USD', 0.6648),
  major('USD', 'CAD', 1.3652),
  major('NZD', 'USD', 0.6095),
  major('USD', 'CHF', 0.8848),

  // ---------------------------- MINORS (all 21 non-USD crosses) ----------------------------
  minor('EUR', 'GBP', 0.8541),
  minor('EUR', 'JPY', 169.52),
  minor('GBP', 'JPY', 198.47),
  minor('EUR', 'CHF', 0.9601),
  minor('GBP', 'CHF', 1.1241),
  minor('AUD', 'JPY', 103.86),
  minor('CAD', 'JPY', 114.42),
  minor('CHF', 'JPY', 176.58),
  minor('NZD', 'JPY', 95.23),
  minor('EUR', 'AUD', 1.6321),
  minor('GBP', 'AUD', 1.9114),
  minor('AUD', 'NZD', 1.0912),
  minor('EUR', 'CAD', 1.4813),
  minor('EUR', 'NZD', 1.7802),
  minor('GBP', 'NZD', 2.0843),
  minor('GBP', 'CAD', 1.7344),
  minor('AUD', 'CAD', 0.9076),
  minor('AUD', 'CHF', 0.5882),
  minor('NZD', 'CAD', 0.8321),
  minor('NZD', 'CHF', 0.5392),
  minor('CAD', 'CHF', 0.6481),

  // ---------------------------- EXOTICS ---------------------------
  exotic('USD', 'TRY', 32.45),
  exotic('USD', 'ZAR', 18.42),
  exotic('USD', 'MXN', 17.15),
  exotic('USD', 'SEK', 10.42),
  exotic('USD', 'NOK', 10.68),
  exotic('USD', 'SGD', 1.3482),
  exotic('USD', 'PLN', 3.985),
  exotic('USD', 'DKK', 6.92),
  exotic('USD', 'HUF', 368.5, 2, 0.01),
  exotic('USD', 'CZK', 23.4),
  exotic('USD', 'CNH', 7.26),
  exotic('USD', 'HKD', 7.81),
  exotic('USD', 'THB', 36.7, 2, 0.01),
  exotic('USD', 'INR', 83.6, 4, 0.0001),
  exotic('USD', 'BRL', 5.12),
  exotic('USD', 'ARS', 1120.5, 3, 0.01),
  exotic('USD', 'CLP', 935.4, 2, 0.01),
  exotic('USD', 'COP', 4120.5, 2, 0.01),
  exotic('USD', 'PHP', 58.4, 4, 0.0001),
  exotic('USD', 'IDR', 16350, 2, 0.01),
  exotic('USD', 'MYR', 4.72),
  exotic('USD', 'KRW', 1378.5, 2, 0.01),
  exotic('USD', 'TWD', 32.55, 4, 0.0001),
  exotic('USD', 'SAR', 3.75),
  exotic('USD', 'AED', 3.6725),
  exotic('USD', 'ILS', 3.72),
  exotic('USD', 'RON', 4.58),
  exotic('USD', 'EGP', 48.5, 4, 0.0001),
  exotic('USD', 'PKR', 278.5, 2, 0.01),
  exotic('USD', 'NGN', 1500, 2, 0.01),
  exotic('EUR', 'TRY', 35.21),
  exotic('EUR', 'ZAR', 20.02),
  exotic('EUR', 'MXN', 18.62),
  exotic('EUR', 'SEK', 11.31),
  exotic('EUR', 'NOK', 11.6),
  exotic('EUR', 'DKK', 7.46),
  exotic('EUR', 'PLN', 4.33),
  exotic('EUR', 'HUF', 400, 2, 0.01),
  exotic('EUR', 'CZK', 25.42),
  exotic('EUR', 'SGD', 1.46),
  exotic('EUR', 'HKD', 8.48),
  exotic('EUR', 'THB', 39.85, 2, 0.01),
  exotic('EUR', 'INR', 90.75, 4, 0.0001),
  exotic('EUR', 'CNH', 7.88),
  exotic('EUR', 'RON', 4.97),
  exotic('GBP', 'ZAR', 23.41),
  exotic('GBP', 'TRY', 43.4),
  exotic('GBP', 'SEK', 14.06),
  exotic('GBP', 'NOK', 14.42),
  exotic('GBP', 'PLN', 5.38),
  exotic('AUD', 'CNH', 4.82),

  // ---------------------------- METALS ----------------------------
  metal('XAU', 'USD', 2350, 2, 0.01, 'high'),
  metal('XAG', 'USD', 28.4, 3, 0.001, 'high'),
  metal('XAU', 'EUR', 2175, 2, 0.01, 'high'),
  metal('XAG', 'EUR', 26.28, 3, 0.001, 'high'),
  metal('XPT', 'USD', 985, 2, 0.01, 'medium'),
  metal('XPD', 'USD', 1020, 2, 0.01, 'medium'),
];

const CRYPTO_STATIC = [
  ...MAJOR_CRYPTO.map(([base, name, price, override]) => crypto(base, name, price, 'crypto-major', override || {})),
  ...ALTCOINS.map(([base, name, price]) => crypto(base, name, price, 'crypto-altcoin')),
  ...SMALLCAPS.map(([base, name, price]) => crypto(base, name, price, 'crypto-smallcap')),
];

export const PAIRS = [...FX_AND_METALS, ...CRYPTO_STATIC];

export const CRYPTO_SYMBOLS = CRYPTO_STATIC.map((p) => p.symbol);

export function getPair(symbol) {
  return PAIRS.find((p) => p.symbol === symbol) || null;
}

export function getPairsByGroup(group) {
  return PAIRS.filter((p) => p.group === group);
}

export function getPairsByCategory(category) {
  return PAIRS.filter((p) => p.category === category);
}

export const CRYPTO_DEFAULT_FEATURED = ['BTC/USD', 'ETH/USD', 'SOL/USD', 'XRP/USD', 'BNB/USD', 'DOGE/USD', 'ADA/USD', 'AVAX/USD'];

/**
 * Complete instrument records for the built-in static catalogue. The shape
 * matches the records returned by GET /api/instruments so the client can use
 * one type for both the live catalogue and the offline fallback.
 */
export function staticInstruments() {
  return PAIRS.map((p) => ({
    symbol: p.symbol,
    base: p.base,
    quote: p.quote,
    name: p.name,
    market: p.market || 'forex',
    group: p.group,
    category: p.category || p.group,
    digits: p.digits,
    pipSize: p.pipSize,
    demoBase: p.demoBase,
    referencePrice: p.demoBase,
    referenceSource: 'demo-reference',
    exchanges: [],
    exchangeListings: [],
    primaryExchange: null,
    liquidity: p.liquidity || 'unknown',
    liquidityBasis: 'static-guidance',
    vol24hUsd: null,
    dataStatus: 'demo-analysis',
    liveDataAvailable: false,
    dataWarning: null,
    sources: ['static-catalog'],
    listedAt: null,
    rank: null,
  }));
}
