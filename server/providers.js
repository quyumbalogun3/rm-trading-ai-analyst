// Server-only provider registry.
// The Twelve Data API key is read exclusively on the server by
// server/twelveData.js. Presence is reported as a boolean; key values and
// provider URLs are never returned to clients or written to logs.

import { twelveDataClient } from './twelveData.js';

export const liveDataNotice =
  'Live market data is requested server-side from Twelve Data for EUR/USD, GBP/USD and XAU/USD only after validation. If the provider is unconfigured, rate-limited, stale or unavailable, the response is clearly labelled DEMO data for evaluation only. No real-money trade execution is implemented.';

export function providerStatus() {
  const td = twelveDataClient.status();
  const twelve = {
    ...td,
    id: 'twelvedata',
    name: 'Twelve Data',
    purpose: 'Forex and metals candles / quotes (EUR/USD, GBP/USD, XAU/USD)',
    assetClass: 'Forex / Metals',
    apiKeyConfigured: td.configured,
    adapterEnabled: true,
    connected: td.connected,
    note: td.detail,
  };
  const future = [
    {
      id: 'alphavantage',
      name: 'Alpha Vantage',
      purpose: 'Future integration slot',
      envKey: 'ALPHA_VANTAGE_API_KEY',
      assetClass: 'Forex / Equities',
      apiKeyConfigured: Boolean(process.env.ALPHA_VANTAGE_API_KEY),
      adapterEnabled: false,
      connected: false,
      status: 'not_connected',
      detail: 'Not implemented in this build; no data is requested from this provider.',
      note: 'Not implemented in this build; no data is requested from this provider.',
    },
    {
      id: 'polygon',
      name: 'Polygon.io',
      purpose: 'Future integration slot',
      envKey: 'POLYGON_API_KEY',
      assetClass: 'Forex / Equities',
      apiKeyConfigured: Boolean(process.env.POLYGON_API_KEY),
      adapterEnabled: false,
      connected: false,
      status: 'not_connected',
      detail: 'Not implemented in this build; no data is requested from this provider.',
      note: 'Not implemented in this build; no data is requested from this provider.',
    },
  ];
  return [twelve, ...future];
}
