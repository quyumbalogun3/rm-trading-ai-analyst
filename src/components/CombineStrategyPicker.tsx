// Compact strategy picker for Combine 5.
// Replaces the native mobile <select> (which opens as a full-screen Android
// dropdown) with a bounded, internally scrollable panel that has an explicit
// Close button and closes immediately when a strategy is chosen.

import { useEffect, useMemo, useRef, useState } from 'react';
import { STRATEGIES } from '../engine/strategies/registry';
import { STRATEGY_COLORS, STRATEGY_TAGS } from '../engine/combine';

export default function CombineStrategyPicker({
  slotIndex,
  currentId,
  picked,
  onSelect,
  onClose,
}: {
  slotIndex: number;
  currentId: string;
  picked: string[];
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const tag = STRATEGY_TAGS[slotIndex];
  const color = STRATEGY_COLORS[slotIndex];

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return STRATEGIES;
    return STRATEGIES.filter((s) => {
      const haystack = `${s.number} ${s.name} ${s.shortName} ${s.category}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [query]);

  return (
    <div
      className="combine-picker-overlay"
      data-testid="combine-picker-overlay"
      role="presentation"
      onClick={onClose}
    >
      <section
        className="combine-picker-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="combine-picker-title"
        data-testid="combine-strategy-panel"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="combine-picker-head">
          <div className="combine-picker-heading">
            <span className="combine-tag" style={{ background: color }}>
              {tag}
            </span>
            <div>
              <h2 id="combine-picker-title">Choose a strategy</h2>
              <p>
                Pick one of the 30 strategies for slot {tag}. Choosing a strategy already used in
                another slot swaps the two.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="combine-picker-close"
            data-testid="close-strategy-selector"
            aria-label={`Close strategy selector for ${tag}`}
            onClick={onClose}
          >
            <span aria-hidden="true">✕</span>
            <span>Close</span>
          </button>
        </header>

        <label className="combine-picker-search">
          <span className="sr-only">Search strategies</span>
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by strategy name, number or category…"
            aria-label="Search strategies"
            data-testid="combine-picker-search"
          />
        </label>

        <div className="combine-picker-count" aria-live="polite">
          {list.length} of {STRATEGIES.length} strategies
        </div>

        <div
          className="combine-picker-list"
          role="listbox"
          aria-label={`Strategies for ${tag}`}
          data-testid="combine-picker-list"
        >
          {list.map((s) => {
            const usedAt = picked.indexOf(s.id);
            const selected = s.id === currentId;
            const usedElsewhere = usedAt >= 0 && usedAt !== slotIndex;
            return (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={selected}
                className={`combine-picker-option${selected ? ' selected' : ''}`}
                data-testid={`combine-option-${s.id}`}
                onClick={() => onSelect(s.id)}
              >
                <span className="combine-picker-option-num">{String(s.number).padStart(2, '0')}</span>
                <span className="combine-picker-option-info">
                  <strong>{s.name}</strong>
                  <span>
                    {s.category}
                    {usedElsewhere ? ` · used in ${STRATEGY_TAGS[usedAt]} (tap to swap)` : ''}
                  </span>
                </span>
                {selected && <span className="combine-picker-option-check">Current</span>}
              </button>
            );
          })}
          {list.length === 0 && (
            <p className="combine-picker-empty" data-testid="combine-picker-empty">
              No strategies match “{query.trim()}”.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
