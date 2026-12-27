// Thirty trading strategies: browse, search and filter 30 individually
// clickable strategy cards. Each card opens its own independent analysis page
// (/strategies/:id) with its own chart, calculations and trading results.

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ActionBadge, Card, DemoFlag, Empty, Spinner } from '../components/ui';
import { useApp } from '../state/AppContext';
import { STRATEGIES } from '../engine/strategies/registry';
import { runAllStrategies } from '../engine/analysis';
import type { StrategyCategory } from '../engine/types';

const CATEGORIES: ('All' | StrategyCategory)[] = ['All', 'Trend', 'Oscillator', 'Breakout', 'Volume'];

export default function Strategies() {
  const { symbol, pair, timeframe, candles, status } = useApp();
  const [category, setCategory] = useState<'All' | StrategyCategory>('All');
  const [query, setQuery] = useState('');

  const batch = useMemo(() => {
    if (candles.length < 40) return [];
    try {
      return runAllStrategies(STRATEGIES, candles);
    } catch {
      return [];
    }
  }, [candles]);

  const byId = useMemo(() => {
    const map = new Map<string, (typeof batch)[number]>();
    for (const b of batch) map.set(b.strategy.id, b);
    return map;
  }, [batch]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return STRATEGIES.filter((s) => {
      if (category !== 'All' && s.category !== category) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.shortName.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        `#${s.number}` === q ||
        String(s.number) === q
      );
    });
  }, [category, query]);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Thirty <span>Strategies</span>
          </h1>
          <p className="page-sub">
            Each strategy is an independent engine with its own indicators, rule logic, entry / stop / target calculation and analysis page.
          </p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
          <span className="pill">{STRATEGIES.length} strategies</span>
        </div>
      </div>

      <Card
        title={`${symbol} · ${timeframe}`}
        subtitle={`${pair.name} · current analysis across all 30 engines`}
        right={
          <div className="chip-row" role="group" aria-label="Filter strategy category">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" className={`chip ${category === c ? 'active' : ''}`} aria-pressed={category === c} onClick={() => setCategory(c)}>
                {c}
              </button>
            ))}
          </div>
        }
      >
        <div className="row">
          <label className="field" style={{ flex: 1, minWidth: 220 }}>
            <span className="field-label">Search strategies</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Fibonacci, RSI, breakout, #12…"
              aria-label="Search strategies"
            />
          </label>
          <span className="mute small" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>
            Showing {filtered.length} of {STRATEGIES.length}
          </span>
        </div>
      </Card>

      {candles.length < 40 ? (
        <Spinner label="Loading market data for strategy scan…" />
      ) : filtered.length === 0 ? (
        <Empty title="No strategies match your filter">Try clearing the search query or choosing another category.</Empty>
      ) : (
        <div className="grid grid-3">
          {filtered.map((s) => {
            const res = byId.get(s.id);
            return (
              <Link key={s.id} to={`/strategies/${s.id}`} className="strategy-card" aria-label={`Open strategy ${s.number} ${s.name}`}>
                <div className="strategy-card-top">
                  <span className="strategy-num">{String(s.number).padStart(2, '0')}</span>
                  <span className={`pill pill-cat-${s.category.toLowerCase()}`}>{s.category}</span>
                </div>
                <div className="strategy-name">{s.name}</div>
                <div className="strategy-short">{s.shortName}</div>
                <p className="strategy-desc">{s.description}</p>
                <div className="strategy-meta">
                  <span className="mute small">Best TF:</span>
                  <span className="row small" style={{ gap: 4, flexWrap: 'wrap' }}>
                    {s.bestTimeframes.map((tf) => (
                      <span key={tf} className="pill pill-mute">
                        {tf}
                      </span>
                    ))}
                  </span>
                </div>
                <div className="strategy-foot">
                  {res ? (
                    <>
                      <ActionBadge action={res.setup.action} size="sm" />
                      <span className="mute small">{res.setup.confidence}% conf.</span>
                    </>
                  ) : (
                    <span className="mute small">awaiting data…</span>
                  )}
                  <span className="strategy-arrow" aria-hidden>
                    →
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <div className="notice">
        <span aria-hidden>ℹ</span>
        <span>
          All strategy results are calculated from <strong>demo candles</strong> with clearly labelled rules. They are analytical illustrations, not financial advice or guaranteed signals.
        </span>
      </div>
    </div>
  );
}
