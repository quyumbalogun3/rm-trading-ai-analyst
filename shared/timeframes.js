// Shared timeframe definitions (used by both the browser client and the Node API).
export const TIMEFRAMES = [
  { id: 'M1', label: 'M1', minutes: 1, name: '1 Minute' },
  { id: 'M5', label: 'M5', minutes: 5, name: '5 Minutes' },
  { id: 'M15', label: 'M15', minutes: 15, name: '15 Minutes' },
  { id: 'M30', label: 'M30', minutes: 30, name: '30 Minutes' },
  { id: 'H1', label: 'H1', minutes: 60, name: '1 Hour' },
  { id: 'H4', label: 'H4', minutes: 240, name: '4 Hours' },
  { id: 'D1', label: 'D1', minutes: 1440, name: '1 Day' },
  { id: 'W1', label: 'W1', minutes: 10080, name: '1 Week' },
];

export const TIMEFRAME_IDS = TIMEFRAMES.map((t) => t.id);

export function getTimeframe(id) {
  return TIMEFRAMES.find((t) => t.id === id) || null;
}
