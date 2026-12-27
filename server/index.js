// RM Trading AI Analyst - API + static server.
// Serves the built React client from dist/ and a small market-data API.
// This server NEVER executes trades and never places real orders.
// Live market data is NOT connected by default: every candle response is
// flagged { source: 'DEMO', isLive: false } until a real provider adapter is
// implemented and credentials are provided.

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateDemoCandles, summarizeDemoQuote, hashString } from './demoMarket.js';
import { PAIRS, getPair } from '../shared/pairs.js';
import { TIMEFRAME_IDS, getTimeframe } from '../shared/timeframes.js';
import { providerStatus, liveDataNotice } from './providers.js';
import { getCatalog, getCatalogSync, resolveInstrument, catalogMeta } from './instruments.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// ------------------------------- API ---------------------------------------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'rm-trading-ai-analyst',
    time: new Date().toISOString(),
    dataMode: 'demo',
    tradingExecution: false,
  });
});

app.get('/api/market/status', (_req, res) => {
  res.json({
    mode: 'demo',
    liveConnected: false,
    tradingExecutionEnabled: false,
    notice: liveDataNotice,
    providers: providerStatus(),
    checkedAt: new Date().toISOString(),
  });
});

// Searchable instrument catalogue. Combines the built-in static catalogue with
// live discovery from connected public exchange endpoints (Kraken/OKX/CoinGecko
// names). It never invents symbols or prices; instruments with no usable
// reference price are flagged dataStatus='unavailable'.
app.get('/api/instruments', async (req, res, next) => {
  try {
    const refresh = String(req.query.refresh || '') === '1';
    const catalog = await getCatalog({ force: refresh });
    res.set('Cache-Control', 'no-store');
    return res.json({
      ...catalogMeta(catalog),
      liveDataConnected: false,
      categories: catalog.categories,
      instruments: catalog.instruments,
    });
  } catch (err) {
    return next(err);
  }
});

app.get('/api/pairs', (req, res) => {
  const q = String(req.query.query || '').trim().toLowerCase();
  const list = q
    ? PAIRS.filter(
        (p) =>
          p.symbol.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          p.base.toLowerCase().includes(q) ||
          p.quote.toLowerCase().includes(q)
      )
    : PAIRS;
  res.json({ source: 'static-instrument-list', count: list.length, pairs: list });
});

// Candles endpoint. `/api/market/candles` is the canonical path; `/api/candles`
// is kept as a backward-compatible alias. Accepts `limit` (canonical) or
// `count` (alias), clamped to 60..1200. Responses are always DEMO data unless a
// live provider adapter is implemented ({ source: 'DEMO', isLive: false }).
async function candlesHandler(req, res, next) {
  const symbol = String(req.query.symbol || '').toUpperCase().trim();
  const timeframe = String(req.query.timeframe || 'H1').toUpperCase().trim();
  const exchangeRaw = String(req.query.exchange || '').toUpperCase().trim();
  const rawCount = Number(req.query.limit || req.query.count || 420);
  const count = Number.isFinite(rawCount) ? Math.max(60, Math.min(1200, Math.floor(rawCount))) : 420;

  if (!TIMEFRAME_IDS.includes(timeframe)) {
    return res.status(400).json({ error: 'unknown_timeframe', message: `Timeframe must be one of ${TIMEFRAME_IDS.join(', ')}.` });
  }
  try {
    const instrument = await resolveInstrument(symbol);
    if (!instrument) {
      return res.status(400).json({ error: 'unknown_symbol', message: `Symbol ${symbol || '(empty)'} is not in the instrument catalogue.` });
    }
    let exchange = null;
    if (instrument.market === 'crypto' && Array.isArray(instrument.exchanges) && instrument.exchanges.length > 0) {
      if (exchangeRaw && !instrument.exchanges.includes(exchangeRaw)) {
        return res.status(400).json({
          error: 'unknown_exchange',
          message: `${exchangeRaw} does not list ${instrument.symbol}. Available exchanges: ${instrument.exchanges.join(', ')}.`,
          exchanges: instrument.exchanges,
        });
      }
      exchange = exchangeRaw || instrument.primaryExchange || instrument.exchanges[0] || null;
    }
    if (instrument.dataStatus === 'unavailable' || !Number.isFinite(instrument.demoBase) || instrument.demoBase <= 0) {
      return res.status(409).json({
        error: 'instrument_data_unavailable',
        message: `${instrument.symbol} has no reference price yet, so no analysis or DEMO candles can be produced. ${instrument.dataWarning || 'Wait for a listing with a reference price or choose another instrument.'}`,
        symbol: instrument.symbol,
        exchange,
        source: 'unavailable',
        isLive: false,
        dataStatus: 'unavailable',
      });
    }
    res.set('Cache-Control', 'no-store');
    const payload = generateDemoCandles(symbol, timeframe, count, { instrument, exchange });
    return res.json({
      ...payload,
      exchange,
      dataStatus: instrument.dataStatus,
      liquidity: instrument.liquidity,
      dataWarning: instrument.dataWarning,
    });
  } catch (err) {
    return next(err);
  }
}

app.get('/api/market/candles', candlesHandler);
app.get('/api/candles', candlesHandler);

app.get('/api/quote', async (req, res, next) => {
  const symbol = String(req.query.symbol || '').toUpperCase().trim();
  const exchangeRaw = String(req.query.exchange || '').toUpperCase().trim();
  try {
    const instrument = await resolveInstrument(symbol);
    if (!instrument) {
      return res.status(400).json({ error: 'unknown_symbol', message: `Symbol ${symbol || '(empty)'} is not in the instrument catalogue.` });
    }
    let exchange = null;
    if (instrument.market === 'crypto' && Array.isArray(instrument.exchanges) && instrument.exchanges.length > 0) {
      if (exchangeRaw && !instrument.exchanges.includes(exchangeRaw)) {
        return res.status(400).json({
          error: 'unknown_exchange',
          message: `${exchangeRaw} does not list ${instrument.symbol}. Available exchanges: ${instrument.exchanges.join(', ')}.`,
          exchanges: instrument.exchanges,
        });
      }
      exchange = exchangeRaw || instrument.primaryExchange || instrument.exchanges[0] || null;
    }
    if (instrument.dataStatus === 'unavailable' || !Number.isFinite(instrument.demoBase) || instrument.demoBase <= 0) {
      return res.status(409).json({
        error: 'instrument_data_unavailable',
        message: `${instrument.symbol} has no reference price yet, so no quote is available. ${instrument.dataWarning || ''}`.trim(),
        symbol: instrument.symbol,
        exchange,
        source: 'unavailable',
        isLive: false,
        dataStatus: 'unavailable',
      });
    }
    const payload = summarizeDemoQuote(symbol, exchange, instrument);
    return res.json({ ...payload, exchange, dataStatus: instrument.dataStatus, dataWarning: instrument.dataWarning });
  } catch (err) {
    return next(err);
  }
});

// Optional forward-compatible hooks for live integration. When live providers are
// not connected these return 503 with an explicit message - never fake live data.
app.get('/api/live/candles', async (req, res, next) => {
  const symbol = String(req.query.symbol || '').toUpperCase().trim();
  const timeframe = String(req.query.timeframe || 'H1').toUpperCase().trim();
  try {
    const instrument = await resolveInstrument(symbol);
    if (!instrument || !getTimeframe(timeframe)) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    return res.status(503).json({
      error: 'live_data_not_connected',
      message: liveDataNotice,
      requested: { symbol, timeframe, exchange: String(req.query.exchange || '').toUpperCase().trim() || null },
      source: 'unavailable',
      isLive: false,
    });
  } catch (err) {
    return next(err);
  }
});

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
