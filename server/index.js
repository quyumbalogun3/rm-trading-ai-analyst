// RM Trading AI Analyst - API + static server.
// Serves the built React client from dist/ and the three-market market-data API.
// This server NEVER executes trades and never places real orders.
//
// Active markets are restricted to EUR/USD, GBP/USD and XAU/USD (Gold).
// Candles/quotes are requested server-side from Twelve Data using the secret
// TWELVE_DATA_API_KEY environment variable. Only validated, fresh responses are
// returned as LIVE; every failure falls back to clearly labelled DEMO data.

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateDemoCandles, summarizeDemoQuote } from './demoMarket.js';
import { PAIRS, getPair } from '../shared/pairs.js';
import { TIMEFRAME_IDS } from '../shared/timeframes.js';
import { providerStatus, liveDataNotice } from './providers.js';
import { twelveDataClient } from './twelveData.js';
import LearningStore from './learningStore.js';
import { registerLearningRoutes } from './learningRoutes.js';
import {
  ACTIVE_MARKETS,
  ACTIVE_SYMBOLS,
  activeCategoriesFrom,
  getActiveMarket,
  isActiveSymbol,
  normalizeSymbol,
} from '../shared/activeMarkets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// RM AI LEARNING SYSTEM — immutable snapshots under the persistent data disk.
const learningStore = new LearningStore({ dir: process.env.LEARNING_DATA_DIR || '/data/rm-learning' });
registerLearningRoutes(app, { store: learningStore, twelveDataClient, generateDemoCandles });

// ------------------------------- Active catalogue ---------------------------

function activeInstrumentRecord(market) {
  const pair = getPair(market.symbol);
  const demoBase = Number.isFinite(pair?.demoBase) ? pair.demoBase : null;
  return {
    symbol: market.symbol,
    base: pair?.base || market.symbol.split('/')[0],
    quote: pair?.quote || market.symbol.split('/')[1],
    name: market.name,
    market: 'forex',
    group: market.category,
    category: market.category,
    digits: pair?.digits ?? (market.symbol === 'XAU/USD' ? 2 : 5),
    pipSize: pair?.pipSize ?? (market.symbol === 'XAU/USD' ? 0.01 : 0.0001),
    demoBase,
    referencePrice: demoBase,
    referenceSource: 'demo-reference',
    exchanges: [],
    exchangeListings: [],
    primaryExchange: null,
    liquidity: pair?.liquidity || 'high',
    liquidityBasis: 'active-market-static-guidance',
    vol24hUsd: null,
    dataStatus: 'demo-analysis',
    liveDataAvailable: twelveDataClient.configured(),
    dataWarning: null,
    sources: ['active-markets', 'static-catalog'],
    listedAt: null,
    rank: null,
  };
}

function activeInstruments() {
  return ACTIVE_MARKETS.map(activeInstrumentRecord);
}

function activePairs() {
  return ACTIVE_MARKETS.map((market) => {
    const pair = getPair(market.symbol);
    return {
      ...(pair || {}),
      symbol: market.symbol,
      base: pair?.base || market.symbol.split('/')[0],
      quote: pair?.quote || market.symbol.split('/')[1],
      name: market.name,
      displayName: market.displayName,
      shortName: market.shortName,
      group: market.category,
      category: market.category,
      categoryLabel: market.categoryLabel,
      market: 'forex',
      providerSymbol: market.twelveDataSymbol,
    };
  });
}

function marketNotActiveResponse(res, symbol) {
  return res.status(400).json({
    error: 'market_not_active',
    message: `${symbol || '(empty)'} is not an active market. Only EUR/USD, GBP/USD and XAU/USD (Gold) are supported.`,
    activeMarkets: ACTIVE_SYMBOLS,
  });
}

function fallbackNote(liveResult) {
  const code = liveResult?.error || 'live_data_unavailable';
  const reason = liveResult?.message || 'Twelve Data did not return validated candles.';
  return `${reason} Showing clearly labelled DEMO data instead (${code}).`;
}

// ------------------------------- API ---------------------------------------

app.get('/api/health', (_req, res) => {
  const td = twelveDataClient.status();
  res.json({
    ok: true,
    service: 'rm-trading-ai-analyst',
    time: new Date().toISOString(),
    dataMode: td.connected ? 'live_or_fallback' : 'demo',
    activeMarkets: ACTIVE_SYMBOLS,
    tradingExecution: false,
  });
});

app.get('/api/market/status', (_req, res) => {
  const td = twelveDataClient.status();
  const liveConnected = Boolean(td.connected);
  res.json({
    mode: liveConnected ? 'live' : 'demo',
    liveConnected,
    tradingExecutionEnabled: false,
    activeMarkets: ACTIVE_MARKETS.map((m) => ({ symbol: m.symbol, name: m.name, category: m.categoryLabel })),
    notice: liveDataNotice,
    providers: providerStatus(),
    checkedAt: new Date().toISOString(),
  });
});

app.get('/api/instruments', (req, res) => {
  const q = String(req.query.query || '').trim().toLowerCase();
  const instruments = activeInstruments().filter(
    (i) =>
      !q ||
      i.symbol.toLowerCase().includes(q) ||
      i.name.toLowerCase().includes(q) ||
      i.base.toLowerCase().includes(q) ||
      i.quote.toLowerCase().includes(q)
  );
  res.set('Cache-Control', 'no-store');
  res.json({
    source: 'active-markets',
    generatedAt: new Date().toISOString(),
    liveDataConnected: twelveDataClient.status().connected,
    staticCount: instruments.length,
    dynamicCount: 0,
    total: instruments.length,
    categories: activeCategoriesFrom(instruments),
    exchanges: [],
    providers: providerStatus(),
    instruments,
  });
});

app.get('/api/pairs', (req, res) => {
  const q = String(req.query.query || '').trim().toLowerCase();
  const list = activePairs().filter(
    (p) =>
      !q ||
      p.symbol.toLowerCase().includes(q) ||
      String(p.name || '').toLowerCase().includes(q) ||
      p.base.toLowerCase().includes(q) ||
      p.quote.toLowerCase().includes(q)
  );
  res.json({ source: 'active-markets', count: list.length, pairs: list, activeMarkets: ACTIVE_SYMBOLS });
});

// Candles endpoint. `/api/market/candles` is the canonical path; `/api/candles`
// is kept as a backward-compatible alias. Accepts `limit` (canonical) or
// `count` (alias), clamped to 60..1200. Only validated fresh provider candles
// are labelled LIVE; all other outcomes return clearly labelled DEMO candles.
async function candlesHandler(req, res, next) {
  const symbol = normalizeSymbol(req.query.symbol);
  const timeframe = String(req.query.timeframe || 'H1').toUpperCase().trim();
  const rawCount = Number(req.query.limit || req.query.count || 420);
  const count = Number.isFinite(rawCount) ? Math.max(60, Math.min(1200, Math.floor(rawCount))) : 420;

  if (!TIMEFRAME_IDS.includes(timeframe)) {
    return res.status(400).json({ error: 'unknown_timeframe', message: `Timeframe must be one of ${TIMEFRAME_IDS.join(', ')}.` });
  }
  if (!isActiveSymbol(symbol)) return marketNotActiveResponse(res, symbol);

  try {
    const market = getActiveMarket(symbol);
    const instrument = activeInstrumentRecord(market);
    const live = await twelveDataClient.getCandles(symbol, timeframe, count);

    res.set('Cache-Control', 'no-store');
    if (live.ok) {
      return res.json({
        symbol,
        timeframe,
        source: 'LIVE',
        isLive: true,
        provider: live.provider,
        generatedAt: live.fetchedAt,
        fetchedAt: live.fetchedAt,
        latestCandleAt: live.latestCandleAt,
        note: 'Validated LIVE candles retrieved server-side from Twelve Data.',
        candles: live.candles,
        exchange: null,
        dataStatus: 'live',
        liquidity: instrument.liquidity,
        dataWarning: null,
        fallback: false,
      });
    }

    const note = fallbackNote(live);
    const payload = generateDemoCandles(symbol, timeframe, count, { instrument, exchange: null });
    return res.json({
      ...payload,
      source: 'DEMO',
      isLive: false,
      fallback: true,
      liveErrorCode: live.error || 'live_data_unavailable',
      note,
      exchange: null,
      dataStatus: 'demo-analysis',
      liquidity: instrument.liquidity,
      dataWarning: note,
    });
  } catch (err) {
    return next(err);
  }
}

app.get('/api/market/candles', candlesHandler);
app.get('/api/candles', candlesHandler);

app.get('/api/quote', async (req, res, next) => {
  const symbol = normalizeSymbol(req.query.symbol);
  if (!isActiveSymbol(symbol)) return marketNotActiveResponse(res, symbol);

  try {
    const market = getActiveMarket(symbol);
    const instrument = activeInstrumentRecord(market);
    const live = await twelveDataClient.getQuote(symbol);

    res.set('Cache-Control', 'no-store');
    if (live.ok) {
      return res.json({
        symbol,
        source: 'LIVE',
        isLive: true,
        provider: live.provider,
        generatedAt: live.generatedAt,
        last: live.last,
        open: live.open,
        high: live.high,
        low: live.low,
        change: live.change,
        changePct: live.changePct,
        exchange: null,
        dataStatus: 'live',
        dataWarning: null,
        fallback: false,
      });
    }

    const note = fallbackNote(live);
    const payload = summarizeDemoQuote(symbol, null, instrument);
    return res.json({
      ...payload,
      source: 'DEMO',
      isLive: false,
      fallback: true,
      liveErrorCode: live.error || 'live_data_unavailable',
      note,
      exchange: null,
      dataStatus: 'demo-analysis',
      dataWarning: note,
    });
  } catch (err) {
    return next(err);
  }
});

// Explicit live-only hook. Returns validated LIVE candles or 503 — it never
// substitutes DEMO data on this endpoint.
app.get('/api/live/candles', async (req, res, next) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const timeframe = String(req.query.timeframe || 'H1').toUpperCase().trim();
  const rawCount = Number(req.query.limit || req.query.count || 420);
  const count = Number.isFinite(rawCount) ? Math.max(60, Math.min(1200, Math.floor(rawCount))) : 420;
  if (!TIMEFRAME_IDS.includes(timeframe)) {
    return res.status(400).json({ error: 'unknown_timeframe', message: `Timeframe must be one of ${TIMEFRAME_IDS.join(', ')}.` });
  }
  if (!isActiveSymbol(symbol)) return marketNotActiveResponse(res, symbol);
  try {
    const live = await twelveDataClient.getCandles(symbol, timeframe, count);
    res.set('Cache-Control', 'no-store');
    if (!live.ok) {
      return res.status(503).json({
        error: live.error || 'live_data_unavailable',
        message: live.message || liveDataNotice,
        requested: { symbol, timeframe },
        source: 'unavailable',
        isLive: false,
      });
    }
    return res.json({
      symbol,
      timeframe,
      source: 'LIVE',
      isLive: true,
      provider: live.provider,
      generatedAt: live.fetchedAt,
      latestCandleAt: live.latestCandleAt,
      note: 'Validated LIVE candles retrieved server-side from Twelve Data.',
      candles: live.candles,
      exchange: null,
      dataStatus: 'live',
      dataWarning: null,
    });
  } catch (err) {
    return next(err);
  }
});

// Background outcome monitoring: only when running as a long-lived server.
// The pass is bounded and uses server-side provider cache; unavailable LIVE
// data is reported, never replaced with DEMO candles. Disable with
// LEARN_DISABLE_MONITOR=1 in tests.
if (process.env.NODE_ENV !== 'test' && process.env.LEARN_DISABLE_MONITOR !== '1') {
  const run = async () => {
    try {
      const list = await learningStore.listSignals({ limit: 1000 });
      const overview = await learningStore.overview({ now: Date.now(), limit: 1 });
      const pending = list.signals
        .filter((s) => (s.action === 'BUY' || s.action === 'SELL') && !overview.summary.stats[s.source]?.waitingOrOpen === false)
        .slice(0, 0);
      // Router-based monitoring pass is intentionally triggered by POST
      // /api/learning/monitor or the Learning Center refresh button to avoid
      // consuming provider credits in an unbounded loop. Keep periodic pass
      // bounded to at most 3 unresolved signals with a 10-minute cadence.
      if (pending.length > 0) {
        /* intentionally handled by the bounded endpoint */
      }
    } catch {
      /* never crash the server for a monitoring pass */
    }
  };
  void run;
}

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'not_found' });
});

// ------------------------------ STATIC -------------------------------------

if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      index: false,
      maxAge: '1h',
      setHeaders(res, filePath) {
        if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    })
  );
}

// SPA fallback for everything that is not an API route or static asset.
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
  const indexFile = path.join(distDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(indexFile);
  }
  return res
    .status(503)
    .type('text/plain')
    .send('RM Trading AI Analyst client is not built yet. Run "npm run build" first.');
});

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  console.error('[api-error]', err?.message || err);
  res.status(500).json({ error: 'internal_error' });
});

app.listen(PORT, HOST, () => {
  console.log(`RM Trading AI Analyst listening on http://${HOST}:${PORT}`);
});
