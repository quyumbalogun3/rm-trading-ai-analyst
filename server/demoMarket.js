// Deterministic DEMO market-data generator.
// These candles are synthetic samples used to exercise the analysis engines.
// They are NOT real quotes, NOT broker prices and NOT trading advice.
// A future live provider adapter can replace generateDemoCandles() behind the
// same response shape ({ symbol, timeframe, source, isLive, candles }).

import { getPair, PAIRS } from '../shared/pairs.js';
import { getTimeframe, TIMEFRAME_IDS } from '../shared/timeframes.js';

const TF_MINUTES = Object.fromEntries(
  ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'].map((id) => {
    const t = getTimeframe(id);
    return [id, t.minutes];
  })
);

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function roundTo(value, digits) {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/**
 * Generates a deterministic OHLCV series for a pair/timeframe.
 * Same symbol + timeframe => same structural series shape (ends near "now").
 */
export function generateDemoCandles(symbol, timeframe, count = 420, options = {}) {
  const pair = options.instrument || getPair(symbol);
  if (!pair) throw new Error(`Unknown pair: ${symbol}`);
  if (!Number.isFinite(pair.demoBase) || pair.demoBase <= 0) {
    throw new Error(`No DEMO reference price available for ${symbol}`);
  }
  const exchangeSeed = options.exchange ? `${options.exchange}|` : '';
  const tf = getTimeframe(timeframe);
  if (!tf) throw new Error(`Unknown timeframe: ${timeframe}`);

  const n = Math.max(60, Math.min(1200, Math.floor(count)));
  const rng = mulberry32(hashString(`${symbol}|${exchangeSeed}${timeframe}|demo-v1`));
  const digits = pair.digits;
  const stepMs = tf.minutes * 60 * 1000;
  const endTime = Math.floor(Date.now() / stepMs) * stepMs;
  const startTime = endTime - (n - 1) * stepMs;

  // Per-candle volatility scales with the timeframe length but stays bounded.
  const sigma = pair.demoBase * 0.00042 * Math.pow(tf.minutes, 0.44);
  const baseVolume = Math.round(900 + 1400 * Math.pow(tf.minutes, 0.2));

  const candles = [];
  // sigma is an absolute price delta, so shift the base price by it directly.
  // (Multiplying demoBase by sigma produced negative prices for high-priced assets.)
  let price = pair.demoBase - sigma * 2.5 * (rng() - 0.35);
  let regimeDrift = 0;
  let regimeLeft = 0;
  let regimeSign = rng() > 0.5 ? 1 : -1;

  for (let i = 0; i < n; i += 1) {
    if (regimeLeft <= 0) {
      regimeLeft = 28 + Math.floor(rng() * 55);
      const regimeRoll = rng();
      if (regimeRoll < 0.32) regimeDrift = 0;
      else if (regimeRoll < 0.68) regimeDrift = regimeSign * 0.34;
      else {
        regimeSign *= -1;
        regimeDrift = regimeSign * 0.34;
      }
    }
    regimeLeft -= 1;

    const open = i === 0 ? price : candles[i - 1].close;
    const gap = (tf.minutes >= 1440 ? gaussian(rng) * sigma * 0.18 : 0) + (rng() - 0.5) * sigma * 0.05;
    const openPx = open + gap;

    // Mean reversion keeps the demo series anchored near its reference price
    // even on high-volatility weekly series, preventing negative or runaway prices.
    const extension = (openPx - pair.demoBase) / (pair.demoBase * 0.12);
    const pull = -Math.max(-1, Math.min(1, extension)) * sigma * 0.5;

    const ret = (regimeDrift + gaussian(rng) * 0.9) * sigma * 0.55 + pull;
    // Occasional impulse candle to create breakouts for the engines to detect.
    const impulse = rng() > 0.94 ? gaussian(rng) * sigma * 1.6 : 0;
    const close = openPx + ret + impulse;

    const wick = sigma * (0.35 + rng() * 0.75);
    const high = Math.max(openPx, close) + wick * rng();
    const low = Math.min(openPx, close) - wick * rng();
    const range = Math.max(high - low, pair.pipSize * 4);
    const bodyRatio = Math.abs(close - openPx) / range;
    const volume = Math.round(baseVolume * (0.55 + rng() * 1.15) * (0.7 + bodyRatio * 0.8) + (rng() > 0.92 ? baseVolume * 0.8 : 0));

    let o = roundTo(openPx, digits);
    let c = roundTo(close, digits);
    let h = roundTo(high, digits);
    let l = roundTo(low, digits);
    if (h < Math.max(o, c)) h = Math.max(o, c);
    if (l > Math.min(o, c)) l = Math.min(o, c);

    candles.push({
      time: startTime + i * stepMs,
      open: o,
      high: h,
      low: l,
      close: c,
      volume,
    });
    price = close;
  }

  return {
    symbol,
    timeframe,
    source: 'DEMO',
    isLive: false,
    generatedAt: new Date().toISOString(),
    note: 'Deterministic simulated candles for analysis-engine evaluation. Not live market data.',
    candles,
  };
}

export function summarizeDemoQuote(symbol, exchange = null, instrument = null) {
  const pair = instrument || getPair(symbol);
  if (!pair) return null;
  if (!Number.isFinite(pair.demoBase) || pair.demoBase <= 0) return null;
  const { candles, generatedAt } = generateDemoCandles(symbol, 'H1', 48, { instrument: pair, exchange });
  const last = candles[candles.length - 1];
  const first = candles[0];
  const change = last.close - first.close;
  return {
    symbol,
    source: 'DEMO',
    isLive: false,
    generatedAt,
    last: last.close,
    open: first.open,
    high: Math.max(...candles.map((c) => c.high)),
    low: Math.min(...candles.map((c) => c.low)),
    change,
    changePct: (change / first.close) * 100,
  };
}

export { PAIRS, TIMEFRAME_IDS };
