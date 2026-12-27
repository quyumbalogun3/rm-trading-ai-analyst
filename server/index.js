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
function candlesHandler(req, res) {
  const symbol = String(req.query.symbol || '').toUpperCase().trim();
  const timeframe = String(req.query.timeframe || 'H1').toUpperCase().trim();
  const rawCount = Number(req.query.limit || req.query.count || 420);
  const count = Number.isFinite(rawCount) ? Math.max(60, Math.min(1200, Math.floor(rawCount))) : 420;

  if (!getPair(symbol)) {
    return res.status(400).json({ error: 'unknown_symbol', message: `Symbol ${symbol || '(empty)'} is not in the instrument list.` });
  }
  if (!TIMEFRAME_IDS.includes(timeframe)) {
    return res.status(400).json({ error: 'unknown_timeframe', message: `Timeframe must be one of ${TIMEFRAME_IDS.join(', ')}.` });
  }

  const payload = generateDemoCandles(symbol, timeframe, count);
  res.set('Cache-Control', 'no-store');
  return res.json(payload);
}

app.get('/api/market/candles', candlesHandler);
app.get('/api/candles', candlesHandler);

app.get('/api/quote', (req, res) => {
  const symbol = String(req.query.symbol || '').toUpperCase().trim();
  if (!getPair(symbol)) {
    return res.status(400).json({ error: 'unknown_symbol', message: `Symbol ${symbol || '(empty)'} is not in the instrument list.` });
  }
  return res.json(summarizeDemoQuote(symbol));
});

// Optional forward-compatible hooks for live integration. When live providers are
// not connected these return 503 with an explicit message - never fake live data.
app.get('/api/live/candles', (req, res) => {
  const symbol = String(req.query.symbol || '').toUpperCase().trim();
  const timeframe = String(req.query.timeframe || 'H1').toUpperCase().trim();
  if (!getPair(symbol) || !getTimeframe(timeframe)) {
    return res.status(400).json({ error: 'invalid_request' });
  }
  res.status(503).json({
    error: 'live_data_not_connected',
    message: liveDataNotice,
    requested: { symbol, timeframe },
    source: 'unavailable',
    isLive: false,
  });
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
