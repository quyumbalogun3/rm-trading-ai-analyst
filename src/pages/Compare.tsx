// Strategy comparison: compare all (or a selected subset of) strategies side
// by side on the current pair/timeframe, with signal, confidence, levels and
// backtest statistics from each strategy's own engine.

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ActionBadge, Card, DemoFlag, Spinner, fmt } from '../components/ui';
import { ExchangeSelect, SymbolSelect, TimeframeSelector } from '../components/controls';
import { useApp } from '../state/AppContext';
import { STRATEGIES } from '../engine/strategies/registry';
import { runBacktest, type BacktestResult } from '../engine/backtest';
import type { StrategyDefinition, StrategySetup } from '../engine/types';

interface Row {
  strategy: StrategyDefinition;
  setup: StrategySetup;
  backtest: BacktestResult | null;
}

export default function Compare() {
  const { symbol, setSymbol, setInstrument, exchange, pair, timeframe, setTimeframe, candles, candlesLoading, status } = useApp();
  const [selected, setSelected] = useState<string[]>([]);
  const [topN, setTopN] = useState<number>(30);
  const [runKey, setRunKey] = useState(0);

  const rows = useMemo<Row[]>(() => {
    if (candles.length < 100) return [];
    const chosen = selected.length > 0 ? STRATEGIES.filter((s) => selected.includes(s.id)) : STRATEGIES;
    const out: Row[] = [];
    for (const s of chosen) {
      try {
        const prepared = s.prepare(candles);
        const last = candles.length - 1;
        const setup =
          last >= prepared.warmup
            ? prepared.evaluate(last)
            : {
                action: 'NO SETUP' as const,
                direction: 'neutral' as const,
                actionable: false,
                confidence: 0,
                entry: null,
                stopLoss: null,
                takeProfit: null,
                riskReward: null,
                condition: 'Insufficient data',
                reasons: [],
                metrics: [],
              };
        let bt: BacktestResult | null = null;
        try {
          bt = runBacktest(s, candles, { pipSize: pair.pipSize, spreadPips: pair.group === 'exotic' ? 2.5 : 1.0 });
        } catch {
          bt = null;
        }
        out.push({ strategy: s, setup, backtest: bt });
      } catch {
        // Strategy evaluation failed for this dataset — skip instead of faking a result.
      }
    }
    out.sort((a, b) => {
      const ea = a.backtest?.stats.expectancyR ?? -99;
      const eb = b.backtest?.stats.expectancyR ?? -99;
      return eb - ea;
    });
    return out.slice(0, topN);
    // runKey is an intentional re-run trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, selected, topN, pair, runKey]);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const digits = pair.digits;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Strategy <span>Comparison</span>
          </h1>
          <p className="page-sub">
            Compare strategies on the same {pair.symbol} {timeframe} candles. Sorted by backtest expectancy (R) — every number comes from that strategy&apos;s own engine.
          </p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
          <button type="button" className="btn btn-gold btn-sm" onClick={() => setRunKey((k) => k + 1)}>
            Re-run comparison
          </button>
        </div>
      </div>

      <Card title="Comparison Setup" subtitle={`${candles.length} ${timeframe} candles · ${selected.length === 0 ? 'all 30 strategies' : `${selected.length} selected strategies`}`}>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <div style={{ minWidth: 230 }}>
            <SymbolSelect value={symbol} exchange={exchange} onChange={(s, ex) => setInstrument(s, ex)} />
            <ExchangeSelect symbol={symbol} />
          </div>
          <div className="field">
            <span className="field-label">Timeframe</span>
            <TimeframeSelector value={timeframe} onChange={setTimeframe} />
          </div>
          <label className="field" style={{ maxWidth: 170 }}>
            <span className="field-label">Show top</span>
            <select value={topN} onChange={(e) => setTopN(Number(e.target.value))} aria-label="Number of strategies to show">
              <option value={10}>Top 10</option>
              <option value={15}>Top 15</option>
              <option value={20}>Top 20</option>
              <option value={30}>All 30</option>
            </select>
          </label>
        </div>
        <div className="chip-row" style={{ marginTop: 12 }}>
          {STRATEGIES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`chip ${selected.includes(s.id) ? 'active' : ''}`}
              aria-pressed={selected.includes(s.id)}
              onClick={() => toggle(s.id)}
              title={s.name}
            >
              #{s.number}
            </button>
          ))}
          {selected.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected([])}>
              Clear selection
            </button>
          )}
        </div>
      </Card>

      <Card title="Side-by-Side Results" subtitle="Signal, confidence, levels and backtest performance" pad={false}>
        {candlesLoading && candles.length === 0 ? (
          <Spinner label="Loading candles…" />
        ) : rows.length === 0 ? (
          <div className="card-body">
            <Spinner label={candles.length < 100 ? 'Waiting for at least 100 candles…' : 'Running comparison…'} />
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
                  <th>Conf.</th>
                  <th>Entry</th>
                  <th>SL</th>
                  <th>TP</th>
                  <th>R:R</th>
                  <th>Trades</th>
                  <th>Win %</th>
                  <th>PF</th>
                  <th>Expectancy</th>
                  <th>Net R</th>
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
                    <td className="mono">{r.setup.confidence}%</td>
                    <td className="mono">{r.setup.actionable ? fmt(r.setup.entry, digits) : '—'}</td>
                    <td className="mono">{r.setup.actionable ? fmt(r.setup.stopLoss, digits) : '—'}</td>
                    <td className="mono">{r.setup.actionable ? fmt(r.setup.takeProfit, digits) : '—'}</td>
                    <td className="mono">{r.setup.riskReward !== null ? `${r.setup.riskReward.toFixed(2)}R` : '—'}</td>
                    <td className="mono">{r.backtest ? r.backtest.stats.trades : '—'}</td>
                    <td className="mono">{r.backtest ? `${r.backtest.stats.winRate.toFixed(1)}%` : '—'}</td>
                    <td className="mono">{r.backtest && r.backtest.stats.profitFactor !== null ? r.backtest.stats.profitFactor.toFixed(2) : '—'}</td>
                    <td className={`mono ${r.backtest && r.backtest.stats.expectancyR >= 0 ? 'up' : 'down'}`}>
                      {r.backtest ? `${r.backtest.stats.expectancyR.toFixed(2)} R` : '—'}
                    </td>
                    <td className={`mono ${r.backtest && r.backtest.stats.netR >= 0 ? 'up' : 'down'}`}>
                      {r.backtest ? `${r.backtest.stats.netR.toFixed(2)} R` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="notice">
        <span aria-hidden>ℹ</span>
        <span>Comparison results are calculated from demo candles and simulated backtests. They illustrate how each engine behaves differently — they are not investment advice.</span>
      </div>
    </div>
  );
}
