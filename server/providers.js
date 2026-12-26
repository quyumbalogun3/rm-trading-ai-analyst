// Provider capability registry.
// Presence of an environment variable is reported as "apiKeyConfigured" only;
// the live adapters are intentionally NOT implemented in this build, so the
// application never pretends that live market data is connected.

export const liveDataNotice =
  'Live market data is not connected. Prices, candles, strategy signals and backtests are computed from deterministic demo data for evaluation only. No real-money trade execution is implemented.';

const PROVIDERS = [
  {
    id: 'twelvedata',
    name: 'Twelve Data',
    envKey: 'TWELVEDATA_API_KEY',
    assetClass: 'Forex / Crypto / Indices',
    adapterEnabled: false,
  },
  {
    id: 'alphavantage',
    name: 'Alpha Vantage',
    envKey: 'ALPHA_VANTAGE_API_KEY',
    assetClass: 'Forex / Equities',
    adapterEnabled: false,
  },
  {
    id: 'polygon',
    name: 'Polygon.io',
    envKey: 'POLYGON_API_KEY',
    assetClass: 'Forex / Equities',
    adapterEnabled: false,
  },
];

// TradingView Lightweight Charts / broker WebSocket feeds are chart-layer
// integrations and are listed in the UI as future integration slots.
export function providerStatus() {
  return PROVIDERS.map((p) => ({
    id: p.id,
    name: p.name,
    envKey: p.envKey,
    assetClass: p.assetClass,
    apiKeyConfigured: Boolean(process.env[p.envKey]),
    adapterEnabled: p.adapterEnabled,
    status: p.adapterEnabled ? 'adapter_pending' : 'not_connected',
    note: p.adapterEnabled
      ? 'Adapter not implemented in this build.'
      : 'Live adapter is not implemented in this build; demo data is used instead.',
  }));
}

export { PROVIDERS };
