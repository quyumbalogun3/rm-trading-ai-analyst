// Shared market controls: timeframe selector, pair selector, watchlist.

import { TIMEFRAMES } from '../../shared/timeframes.js';
import { PAIRS, GROUP_LABELS, getPairsByGroup } from '../../shared/pairs.js';
import type { TimeframeId } from '../engine/types';
import { useApp } from '../state/AppContext';
import InstrumentPicker from './InstrumentPicker';

export function TimeframeSelector({ value, onChange, allowAll = false }: { value: TimeframeId; onChange: (tf: TimeframeId) => void; allowAll?: boolean }) {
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
  label = 'Currency pair',
  exchange,
  compact = false,
}: {
  value: string;
  onChange: (s: string, ex?: string | null) => void;
  label?: string;
  exchange?: string | null;
  compact?: boolean;
}) {
  return <InstrumentPicker value={value} exchange={exchange} onChange={onChange} label={label} compact={compact} />;
}

// Exchange / listing source for instruments that appear on multiple connected
// exchanges. Analysis candles stay DEMO but are seeded per exchange listing.
export function ExchangeSelect({ symbol }: { symbol?: string }) {
  const { pair, exchange, setExchange } = useApp();
  const target = symbol && symbol !== pair.symbol ? null : pair;
  if (!target) return null;
  const listings = Array.isArray(target.exchanges) ? target.exchanges : [];
  if (target.market !== 'crypto' || listings.length === 0) return null;
  const active = exchange && listings.includes(exchange) ? exchange : target.primaryExchange || listings[0];
  const nameOf = (id: string) => (id === 'kraken' ? 'Kraken' : id === 'okx' ? 'OKX' : id.charAt(0).toUpperCase() + id.slice(1));
  if (listings.length === 1) {
    return (
      <div className="exchange-note">
        <span className="field-label">Exchange listing</span>
        <span className="exchange-single">{nameOf(listings[0])}</span>
      </div>
    );
  }
  return (
    <label className="field exchange-field">
      <span className="field-label">Exchange listing</span>
      <select value={active || ''} onChange={(e) => setExchange(e.target.value || null)} aria-label="Exchange listing source">
        {listings.map((id) => (
          <option key={id} value={id}>
            {nameOf(id)}
          </option>
        ))}
      </select>
      <span className="exchange-hint">Listed on {listings.length} connected exchanges · analysis is DEMO</span>
    </label>
  );
}

export function PairCard({
  info,
  quote,
  selected,
  onClick,
}: {
  info: { symbol: string; name: string; group: string; digits: number };
  quote?: { last: number; change: number; changePct: number; source: 'DEMO' | 'LIVE' };
  selected?: boolean;
  onClick?: () => void;
}) {
  const dir = quote ? (quote.change > 0 ? 'up' : quote.change < 0 ? 'down' : 'flat') : 'flat';
  return (
    <button type="button" className={`pair-card ${selected ? 'selected' : ''}`} onClick={onClick} aria-pressed={selected}>
      <div className="pair-card-top">
        <div>
          <div className="pair-symbol">{info.symbol}</div>
          <div className="pair-name">{info.name}</div>
        </div>
        <span className={`pill ${info.group === 'major' ? 'pill-gold' : info.group === 'minor' ? '' : 'pill-mute'}`}>{info.group}</span>
      </div>
      <div className="pair-meta">
        <span className="pair-price">{quote ? quote.last.toFixed(info.digits) : '—'}</span>
        {quote ? (
          <span className={dir}>
            {quote.change >= 0 ? '+' : ''}
            {quote.change.toFixed(info.digits)} ({quote.changePct >= 0 ? '+' : ''}
            {quote.changePct.toFixed(2)}%)
          </span>
        ) : (
          <span className="mute">loading…</span>
        )}
      </div>
    </button>
  );
}

export function Watchlist({ selected, onSelect }: { selected: string; onSelect: (s: string) => void }) {
  return (
    <div className="stack">
      {(['major', 'minor', 'exotic'] as const).map((g) => {
        const pairs = getPairsByGroup(g) as { symbol: string; name: string; group: 'major' | 'minor' | 'exotic'; digits: number; base: string; quote: string; pipSize: number; demoBase: number }[];
        return (
          <div key={g}>
            <div className="pair-group-title">
              {GROUP_LABELS[g as keyof typeof GROUP_LABELS]} · {pairs.length}
            </div>
            <div className="grid grid-auto">
              {pairs.map((p) => (
                <PairCard key={p.symbol} info={p} quote={undefined} selected={p.symbol === selected} onClick={() => onSelect(p.symbol)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export const ALL_PAIRS = PAIRS as { symbol: string; name: string; group: 'major' | 'minor' | 'exotic'; digits: number; base: string; quote: string; pipSize: number; demoBase: number }[];
