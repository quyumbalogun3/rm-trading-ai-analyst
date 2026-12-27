# rm-trading-ai-analyst
Forex live charts and automated 30-strategy trading analysis platform

## Data mode

This build is **DEMO data mode**: market data is deterministic simulated data for
evaluating the analysis engines. No live provider is connected and no real-money
trade execution exists. Every candle/quote payload carries `"source": "DEMO"` and
`"isLive": false` so the UI can never mistake simulated data for live quotes.

## API (documented contract)

- `GET /api/health` — service health (`dataMode: "demo"`, `tradingExecution: false`).
- `GET /api/market/status` — data mode, provider connection status, live-data notice.
- `GET /api/pairs` — instrument list (major, minor, exotic).
- `GET /api/market/candles?symbol=EUR%2FUSD&timeframe=H1&limit=420` — canonical candles endpoint.
  `limit` (or the legacy `count` alias) is clamped to 60..1200. Response:
  `{ symbol, timeframe, source: "DEMO", isLive: false, generatedAt, note, candles }`.
  Legacy alias: `GET /api/candles` (same handler, accepts `count` or `limit`).
  Unknown symbol/timeframe returns `400`.
- `GET /api/quote?symbol=EUR%2FUSD` — latest demo quote (`source: "DEMO"`, `isLive: false`).
- `GET /api/live/candles?symbol=EUR%2FUSD&timeframe=H1` — live-provider hook; returns
  `503 { error: "live_data_not_connected", isLive: false }` until a provider adapter
  is implemented and credentials are configured. It never fakes live data.

## Development

- `npm run dev` — API server + Vite dev client.
- `npm test` — vitest engine regression tests.
- `npm run typecheck` / `npm run build` — TypeScript check and production client build.
- `npm start` — production server (serves `dist/` + API on `0.0.0.0:$PORT`, default 3000).
