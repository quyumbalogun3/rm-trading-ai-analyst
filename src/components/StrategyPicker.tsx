// Simple strategy picker: category tabs, search box and clear clickable cards.
// Used on the home workflow so a trader can choose a strategy in one tap.

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { STRATEGIES } from '../engine/strategies/registry';
import type { StrategyCategory } from '../engine/types';

const CATEGORIES: ('All' | StrategyCategory)[] = ['All', 'Trend', 'Oscillator', 'Breakout', 'Volume'];

export default function StrategyPicker({ limit }: { limit?: number }) {
  const [category, setCategory] = useState<'All' | StrategyCategory>('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return STRATEGIES.filter((s) => {
      if (category !== 'All' && s.category !== category) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.shortName.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        String(s.number) === q
      );
    });
  }, [category, query]);

  const shown = typeof limit === 'number' ? filtered.slice(0, limit) : filtered;

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="chip-row" role="group" aria-label="Filter strategy category">
        {CATEGORIES.map((c) => (
          <button key={c} type="button" className={`chip ${category === c ? 'active' : ''}`} aria-pressed={category === c} onClick={() => setCategory(c)}>
            {c}
          </button>
        ))}
      </div>
      <label className="search-line">
        <span className="sr-only">Search strategies</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search strategies (e.g. RSI, breakout, #12…)"
          aria-label="Search strategies"
        />
      </label>
      {shown.length === 0 ? (
        <p className="mute small" style={{ padding: '8px 2px' }}>
          No strategies match “{query}”.
        </p>
      ) : (
        <div className="strategy-grid">
          {shown.map((s) => (
            <Link key={s.id} to={`/strategies/${s.id}`} className="strategy-card" aria-label={`Open strategy ${s.number} ${s.name}`}>
              <div className="strategy-card-top">
                <span className="strategy-num">{String(s.number).padStart(2, '0')}</span>
                <span className={`pill pill-cat-${s.category.toLowerCase()}`}>{s.category}</span>
              </div>
              <div className="strategy-name">{s.name}</div>
              <p className="strategy-desc">{s.description}</p>
              <div className="strategy-foot">
                <span className="mute small">{s.shortName}</span>
                <span className="strategy-arrow" aria-hidden>
                  →
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
      {typeof limit === 'number' && filtered.length > limit && (
        <div>
          <Link to="/strategies" className="btn btn-ghost btn-sm">
            View all {filtered.length} strategies →
          </Link>
        </div>
      )}
    </div>
  );
}
