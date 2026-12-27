// Backtesting: run any of the 30 strategies over the demo candle history with
// configurable spread and maximum bars in trade, showing trade-by-trade results,
// equity curve and summary statistics.

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Card, DemoFlag, Empty, Spinner, Stat, fmt } from '../components/ui';
import { ExchangeSelect, SymbolSelect, TimeframeSelector } from '../components/controls';
import { useApp } from '../state/AppContext';
import { STRATEGIES } from '../engine/strategies/registry';
import { runBacktest } from '../engine/backtest';
import type { TimeframeId } from '../engine/types';

export default function Backtest() {
  const { symbol, setSymbol, setInstrument, exchange, pair, timeframe, setTimeframe, candles, candlesLoading, status } = useApp();
  const [strategyId, setStrategyId] = useState(STRATEGIES[0].id);
  const [spreadPips, setSpreadPips] = useState(pair.group === 'exotic' ? 2.5 : 1.0);
  const [maxBars, setMaxBars] = useState(60);
  const [showAllTrades, setShowAllTrades] = useState(false);
  const [runKey, setRunKey] = useState(0);

  const strategy = STRATEGIES.find((s) => s.id === strategyId) ?? STRATEGIES[0];

  const result = useMemo(() => {
    if (candles.length < 120) return null;
    try {
      return runBacktest(strategy, candles, {
        pipSize: pair.pipSize,
        spreadPips,
        maxBarsInTrade: maxBars,
      });
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strategy, candles, pair.pipSize, spreadPips, maxBars, runKey]);

  const stats = result?.stats;
  const digits = pair.digits;

  const equityPath = useMemo(() => {
    if (!stats || stats.equityCurve.length === 0) return '';
    const pts = [{ trade: 0, cumulativeR: 0 }, ...stats.equityCurve];
    const min = Math.min(...pts.map((p) => p.cumulativeR), 0);
    const max = Math.max(...pts.map((p) => p.cumulativeR), 0);
    const range = max - min || 1;
    const W = 640;
    const H = 160;
    return pts
      .map((p, i) => {
        const x = (i / Math.max(1, pts.length - 1)) * (W - 20) + 10;
        const y = H - 10 - ((p.cumulativeR - min) / range) * (H - 20);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [stats]);

  const trades = result?.trades ?? [];
  const shownTrades = showAllTrades ? trades : trades.slice(-25).reverse();

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Strategy <span>Backtesting</span>
          </h1>
          <p className="page-sub">
            Simulate one of the 30 strategy engines over historical candles: entry at bar close after signal, exit at stop loss, take profit, time exit or end of data.
          </p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
        </div>
      </div>

      <Card title="Backtest Configuration">
        <div className="form-grid">
          <label className="field" style={{ gridColumn: 'span 2' }}>
            <span className="field-label">Strategy</span>
            <select value={strategyId} onChange={(e) => setStrategyId(e.target.value)} aria-label="Strategy">
              {STRATEGIES.map((s) => (
                <option key={s.id} value={s.id}>
                  #{String(s.number).padStart(2, '0')} — {s.name}
                </option>
              ))}
            </select>
          </label>
          <SymbolSelect value={symbol} exchange={exchange} onChange={(s, ex) => setInstrument(s, ex)} />
            <ExchangeSelect symbol={symbol} />
          <div className="field">
            <span className="field-label">Timeframe</span>
            <TimeframeSelector value={timeframe} onChange={setTimeframe} />
          </div>
          <label className="field">
            <span className="field-label">Spread (pips)</span>
            <input type="number" step="0.1" min="0" max="10" value={spreadPips} onChange={(e) => setSpreadPips(Math.max(0, Number(e.target.value) || 0))} />
          </label>
          <label className="field">
            <span className="field-label">Max bars in trade</span>
            <input type="number" step="5" min="4" max="500" value={maxBars} onChange={(e) => setMaxBars(Math.max(4, Number(e.target.value) || 60))} />
          </label>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn btn-gold" onClick={() => setRunKey((k) => k + 1)}>
            ▶ Run backtest
          </button>
          <Link to={`/strategies/${strategy.id}`} className="btn btn-ghost">
            Open strategy page
          </Link>
          <span className="mute small">
            Using {candles.length} {timeframe} candles of {symbol} {result ? '' : '(needs at least 120)'}
          </span>
        </div>
      </Card>

      {candlesLoading && candles.length === 0 ? (
        <Spinner label="Loading candles…" />
      ) : !result ? (
        <Empty title="Not enough candles">Backtesting needs at least 120 candles for this pair and timeframe.</Empty>
      ) : (
        <>
          <div className="stat-grid">
            <Stat label="Trades" value={stats!.trades} sub={`${stats!.longTrades} long · ${stats!.shortTrades} short`} />
            <Stat label="Win rate" value={`${stats!.winRate.toFixed(1)}%`} tone={stats!.winRate >= 50 ? 'good' : 'neutral'} sub={`${stats!.wins}W / ${stats!.losses}L / ${stats!.breakeven}BE`} />
            <Stat label="Net R" value={`${stats!.netR >= 0 ? '+' : ''}${stats!.netR.toFixed(2)} R`} tone={stats!.netR >= 0 ? 'good' : 'bad'} />
            <Stat label="Expectancy" value={`${stats!.expectancyR.toFixed(2)} R`} tone={stats!.expectancyR >= 0 ? 'good' : 'bad'} sub="Average result per trade" />
            <Stat label="Profit factor" value={stats!.profitFactor === null ? '—' : stats!.profitFactor.toFixed(2)} tone={stats!.profitFactor !== null && stats!.profitFactor >= 1 ? 'good' : 'bad'} />
            <Stat label="Max drawdown" value={`${stats!.maxDrawdownR.toFixed(2)} R`} tone="bad" />
            <Stat label="Total pips" value={`${stats!.totalPips >= 0 ? '+' : ''}${stats!.totalPips.toFixed(1)}`} tone={stats!.totalPips >= 0 ? 'good' : 'bad'} />
            <Stat label="Streaks" value={`${stats!.longestWinStreak}W / ${stats!.longestLossStreak}L`} />
            <Stat label="Signals" value={result.signals.length} sub="Raw BUY / SELL signals" tone="blue" />
          </div>

          <Card title="Equity Curve" subtitle="Cumulative R across closed trades">
            {stats!.equityCurve.length === 0 ? (
              <Empty title="No trades were generated">This strategy produced no closed trades on this dataset with the chosen settings.</Empty>
            ) : (
              <div className="equity-wrap">
                <svg viewBox="0 0 640 160" width="100%" height="160" role="img" aria-label="Equity curve">
                  <defs>
                    <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="rgba(61,169,252,0.35)" />
                      <stop offset="100%" stopColor="rgba(61,169,252,0.02)" />
                    </linearGradient>
                  </defs>
                  <line x1="10" y1="80" x2="630" y2="80" stroke="rgba(120,160,210,0.22)" strokeDasharray="4 4" />
                  <path d={`${equityPath} L630,160 L10,160 Z`} fill="url(#eqFill)" opacity="0.6" />
                  <path d={equityPath} fill="none" stroke={stats!.netR >= 0 ? '#21c99b' : '#ff5c7a'} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
                </svg>
              </div>
            )}
          </Card>

          <Card
            title="Trade List"
            subtitle={showAllTrades ? `All ${trades.length} trades` : `Most recent ${Math.min(25, trades.length)} of ${trades.length} trades`}
            pad={false}
            right={
              trades.length > 25 ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowAllTrades((v) => !v)}>
                  {showAllTrades ? 'Show latest 25' : 'Show all trades'}
                </button>
              ) : undefined
            }
          >
            {trades.length === 0 ? (
              <div className="card-body">
                <Empty title="No trades" />
              </div>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Dir</th>
                      <th>Entry time</th>
                      <th>Entry</th>
                      <th>Stop</th>
                      <th>Target</th>
                      <th>Exit time</th>
                      <th>Exit</th>
                      <th>Outcome</th>
                      <th>Bars</th>
                      <th>Pips</th>
                      <th>R</th>
                      <th>Conf.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shownTrades.map((t) => (
                      <tr key={t.id}>
                        <td className="mono">{t.id}</td>
                        <td>
                          <span className={`pill ${t.direction === 'long' ? 'pill-buy' : 'pill-sell'}`}>{t.direction === 'long' ? 'LONG' : 'SHORT'}</span>
                        </td>
                        <td className="mono small">{new Date(t.entryTime).toLocaleString()}</td>
                        <td className="mono">{fmt(t.entry, digits)}</td>
                        <td className="mono">{fmt(t.stopLoss, digits)}</td>
                        <td className="mono">{fmt(t.takeProfit, digits)}</td>
                        <td className="mono small">{new Date(t.exitTime).toLocaleString()}</td>
                        <td className="mono">{fmt(t.exit, digits)}</td>
                        <td>
                          <span className={`pill ${t.outcome === 'take-profit' ? 'pill-win' : t.outcome === 'stop-loss' ? 'pill-loss' : 'pill-mute'}`}>{t.outcome}</span>
                        </td>
                        <td className="mono">{t.bars}</td>
                        <td className={`mono ${t.pips >= 0 ? 'up' : 'down'}`}>{t.pips >= 0 ? '+' : ''}{t.pips.toFixed(1)}</td>
                        <td className={`mono ${t.rMultiple >= 0 ? 'up' : 'down'}`}>{t.rMultiple >= 0 ? '+' : ''}{t.rMultiple.toFixed(2)}</td>
                        <td className="mono">{t.confidence}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="notice">
            <span aria-hidden>ℹ</span>
            <span>
              Backtest uses deterministic <strong>demo candles</strong> ({symbol} {timeframe}) and simplified execution rules (no slippage, no swap, fixed spread). Past simulated performance does not
              predict future results.
            </span>
          </div>
        </>
      )}
    </div>
  );
}

export type { TimeframeId };
