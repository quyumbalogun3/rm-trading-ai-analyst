// Shared market controls restricted to the three active RM markets:
// EUR/USD, GBP/USD and XAU/USD. No other pair is selectable.

import { TIMEFRAMES } from '../../shared/timeframes.js';
import { ACTIVE_MARKETS, getActiveMarket, getActivePair } from '../../shared/activeMarkets.js';
import type { TimeframeId } from '../engine/types';

export function TimeframeSelector({
  value,
  onChange,
  allowAll = false,
}: {
  value: TimeframeId;
  onChange: (tf: TimeframeId) => void;
  allowAll?: boolean;
}) {
  return (
    <div className="tf-selector" role="tablist" aria-label="Timeframe">
      {(TIMEFRAMES as { id: TimeframeId; name: string }[]).map((tf) => (
        <button
          key={tf.id}
          type="button"
          role="tab"
          aria-selected={value === tf.id}
          aria-label={allowAll ? tf.name : `Timeframe ${tf.name}`}
          title={tf.name}
          className={`tf-btn ${value === tf.id ? 'active' : ''}`}
          onClick={() => onChange(tf.id)}
        >
          {tf.id}
        </button>
      ))}
    </div>
  );
}

export function SymbolSelect({
  value,
  onChange,
  label = 'Trading market',
  compact = false,
}: {
  value: string;
  onChange: (s: string, ex?: string | null) => void;
  label?: string;
  exchange?: string | null;
  compact?: boolean;
}) {
  return (
    <label className={`active-market-select ${compact ? 'compact' : ''}`}>
      {label ? <span>{label}</span> : null}
      <select
        aria-label={label || 'Trading market'}
        value={getActiveMarket(value)?.symbol || 'EUR/USD'}
        onChange={(e) => onChange(e.target.value, null)}
      >
        {ACTIVE_MARKETS.map((m) => (
          <option key={m.symbol} value={m.symbol}>
            {m.symbol} — {m.name}
          </option>
        ))}
      </select>
    </label>
  );
}

// The three active markets are single-source Twelve Data instruments, so there
// is no exchange listing selector to show.
export function ExchangeSelect(_props: { symbol?: string }) {
  return null;
}

export const ALL_PAIRS = ACTIVE_MARKETS.map((m) => {
  const p = getActivePair(m.symbol);
  return {
    symbol: m.symbol,
    name: m.name,
    group: m.category === 'metal' ? 'metal' : 'major',
    digits: p?.digits ?? 5,
    base: p?.base ?? m.symbol.split('/')[0],
    quote: p?.quote ?? 'USD',
    pipSize: p?.pipSize ?? (m.symbol === 'XAU/USD' ? 0.1 : 0.0001),
    demoBase: p?.demoBase ?? 1,
  };
});

export function PairCard({
  info,
  quote,
  selected,
  onClick,
}: {
  info: { symbol: string; name: string; group?: string; digits?: number };
  quote?: { last: number; change: number; changePct: number; source?: string };
  selected?: boolean;
  onClick?: () => void;
}) {
  const digits = info.digits ?? (info.symbol === 'XAU/USD' ? 2 : 5);
  const changeClass = quote && quote.change < 0 ? 'down' : 'up';
  return (
    <button
      type="button"
      className={`pair-card ${selected ? 'selected' : ''}`}
      aria-pressed={Boolean(selected)}
      onClick={onClick}
    >
      <span className="pair-top">
        <strong>{info.symbol}</strong>
        <span className={`pair-source ${quote?.source === 'LIVE' ? 'live' : 'demo'}`}>
          {quote?.source === 'LIVE' ? 'LIVE' : 'DEMO'}
        </span>
      </span>
      <span className="pair-name">{info.name}</span>
      {quote ? (
        <>
          <span className="pair-price">{quote.last.toFixed(digits)}</span>
          <span className={`pair-change ${changeClass}`}>
            {quote.change >= 0 ? '+' : ''}
            {quote.change.toFixed(digits)} ({quote.changePct >= 0 ? '+' : ''}
            {quote.changePct.toFixed(2)}%)
          </span>
        </>
      ) : (
        <span className="pair-change mute">Waiting for market data…</span>
      )}
    </button>
  );
}

export function Watchlist({ selected, onSelect }: { selected: string; onSelect: (s: string) => void }) {
  return (
    <div className="watchlist" role="list" aria-label="Active markets">
      {ACTIVE_MARKETS.map((m) => (
        <button
          key={m.symbol}
          type="button"
          role="listitem"
          className={`watch-row ${selected === m.symbol ? 'active' : ''}`}
          onClick={() => onSelect(m.symbol)}
        >
          <strong>{m.symbol}</strong>
          <span>{m.categoryLabel}</span>
        </button>
      ))}
    </div>
  );
}
