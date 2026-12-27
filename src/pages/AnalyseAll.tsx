// Analyse all 30 strategies: runs every strategy engine on the selected
// pair/timeframe and shows a sortable summary table with counts.

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ActionBadge, Card, DemoFlag, Spinner, Stat, fmt } from '../components/ui';
import { ExchangeSelect, SymbolSelect, TimeframeSelector } from '../components/controls';
import { useApp } from '../state/AppContext';
import { STRATEGIES } from '../engine/strategies/registry';
import { runAllStrategies, countActions } from '../engine/analysis';
import type { Action } from '../engine/types';

type SortKey = 'number' | 'confidence' | 'action';

const ACTION_ORDER: Record<Action, number> = { BUY: 0, SELL: 1, WAIT: 2, CONSOLIDATION: 3, 'NO SETUP': 4 };

export default function AnalyseAll() {
  const { symbol, setSymbol, setInstrument, exchange, pair, timeframe, setTimeframe, candles, candlesLoading, candlesError, reloadCandles, status } = useApp();
  const [filter, setFilter] = useState<'all' | Action>('all');
  const [sort, setSort] = useState<SortKey>('confidence');

  const batch = useMemo(() => {
    if (candles.length < 40) return [];
    try {
      return runAllStrategies(STRATEGIES, candles);
    } catch {
      return [];
    }
  }, [candles]);

  const counts = useMemo(() => countActions(batch), [batch]);

  const rows = useMemo(() => {
    const filtered = filter === 'all' ? batch : batch.filter((b) => b.setup.action === filter);
    const arr = [...filtered];
    if (sort === 'confidence') arr.sort((a, b) => b.setup.confidence - a.setup.confidence);
    else if (sort === 'action') arr.sort((a, b) => ACTION_ORDER[a.setup.action] - ACTION_ORDER[b.setup.action] || b.setup.confidence - a.setup.confidence);
    else arr.sort((a, b) => a.strategy.number - b.strategy.number);
    return arr;
  }, [batch, filter, sort]);

  const digits = pair.digits;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Analyse All <span>30 Strategies</span>
          </h1>
          <p className="page-sub">
            Every strategy engine runs independently on the same {pair.symbol} {timeframe} candles. Each row is that strategy&apos;s own BUY / SELL / WAIT / CONSOLIDATION / NO SETUP calculation.
          </p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
          <Link to="/compare" className="btn btn-gold btn-sm">
            Compare strategies →
          </Link>
        </div>
      </div>

      <Card
        title={`${pair.symbol} · ${pair.name}`}
        subtitle={`${candles.length} ${timeframe} demo candles analysed`}
        right={<TimeframeSelector value={timeframe} onChange={setTimeframe} />}
      >
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <div style={{ minWidth: 230 }}>
            <SymbolSelect value={symbol} exchange={exchange} onChange={(s, ex) => setInstrument(s, ex)} />
            <ExchangeSelect symbol={symbol} />
          </div>
          <div className="field">
            <span className="field-label">Filter signal</span>
            <div className="chip-row">
              {(['all', 'BUY', 'SELL', 'WAIT', 'CONSOLIDATION', 'NO SETUP'] as const).map((a) => (
                <button key={a} type="button" className={`chip ${filter === a ? 'active' : ''}`} aria-pressed={filter === a} onClick={() => setFilter(a)}>
                  {a === 'all' ? 'All' : a}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <span className="field-label">Sort by</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort strategies">
              <option value="confidence">Confidence (high → low)</option>
              <option value="action">Signal (BUY first)</option>
              <option value="number">Strategy number</option>
            </select>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={reloadCandles}>
            Refresh data
          </button>
        </div>
      </Card>

      <div className="stat-grid">
        <Stat label="BUY" value={counts.BUY ?? 0} tone="good" />
        <Stat label="SELL" value={counts.SELL ?? 0} tone="bad" />
        <Stat label="WAIT" value={counts.WAIT ?? 0} tone="gold" />
        <Stat label="CONSOLIDATION" value={counts.CONSOLIDATION ?? 0} tone="blue" />
        <Stat label="NO SETUP" value={counts['NO SETUP'] ?? 0} />
        <Stat label="Strategies" value={batch.length} />
      </div>

      <Card title="Results Table" subtitle={`${rows.length} rows`} pad={false}>
        {candlesLoading && candles.length === 0 ? (
          <Spinner label="Loading candles…" />
        ) : candlesError ? (
          <div className="card-body">
            <div className="error-box" role="alert">{candlesError}</div>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Strategy</th>
                  <th>Category</th>
                  <th>Signal</th>
                  <th>Confidence</th>
                  <th>Entry</th>
                  <th>Stop loss</th>
                  <th>Take profit</th>
                  <th>R:R</th>
                  <th>Condition</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.strategy.id}>
                    <td className="mono">{String(r.strategy.number).padStart(2, '0')}</td>
                    <td>
                      <Link to={`/strategies/${r.strategy.id}`} className="row-link">
                        {r.strategy.name}
                      </Link>
                    </td>
                    <td>
                      <span className="pill pill-mute">{r.strategy.category}</span>
                    </td>
                    <td>
                      <ActionBadge action={r.setup.action} size="sm" />
                    </td>
                    <td>
                      <div className="cell-conf">
                        <div className="conf-bar">
                          <i style={{ width: `${Math.min(100, Math.max(0, r.setup.confidence))}%` }} />
                        </div>
                        <span className="small">{r.setup.confidence}%</span>
                      </div>
                    </td>
                    <td className="mono">{r.setup.actionable ? fmt(r.setup.entry, digits) : '—'}</td>
                    <td className="mono">{r.setup.actionable ? fmt(r.setup.stopLoss, digits) : '—'}</td>
                    <td className="mono">{r.setup.actionable ? fmt(r.setup.takeProfit, digits) : '—'}</td>
                    <td className="mono">{r.setup.riskReward !== null ? `${r.setup.riskReward.toFixed(2)}R` : '—'}</td>
                    <td className="small mute">{r.setup.condition}</td>
                    <td>
                      <Link to={`/strategies/${r.strategy.id}`} className="btn btn-ghost btn-sm">
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={11} style={{ textAlign: 'center', padding: 24 }} className="mute">
                      No strategies match this filter on the current candles.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
