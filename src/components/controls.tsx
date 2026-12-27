// Shared market controls: timeframe selector, pair selector, watchlist.

import { TIMEFRAMES } from '../../shared/timeframes.js';
import { PAIRS, GROUP_LABELS, getPairsByGroup } from '../../shared/pairs.js';
import type { TimeframeId } from '../engine/types';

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

export function SymbolSelect({ value, onChange, label = 'Currency pair' }: { value: string; onChange: (s: string) => void; label?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {(['major', 'minor', 'exotic', 'crypto'] as const).map((g) => {
          const pairs = getPairsByGroup(g) as { symbol: string; name: string }[];
          return (
            <optgroup key={g} label={GROUP_LABELS[g as keyof typeof GROUP_LABELS] ?? g}>
              {pairs.map((p) => (
                <option key={p.symbol} value={p.symbol}>
                  {p.symbol} — {p.name}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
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
