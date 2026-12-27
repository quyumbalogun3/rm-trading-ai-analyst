// Independent analysis page for one strategy: its own chart with chart
// overlays, current BUY / SELL / WAIT / CONSOLIDATION / NO SETUP result, entry,
// stop loss, take profit, risk/reward, metrics, reasoning and a lightweight
// backtest summary run with this strategy's own rules.

import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import CandleChart, { type IndicatorKey } from '../components/CandleChart';
import { TimeframeSelector } from '../components/controls';
import { ActionBadge, Card, DemoFlag, Empty, ErrorBox, Spinner, Stat, fmt } from '../components/ui';
import { useApp } from '../state/AppContext';
import { getStrategyById, getStrategyByNumber } from '../engine/strategies/registry';
import { runStrategy } from '../engine/analysis';
import { runBacktest } from '../engine/backtest';
import type { Zone } from '../engine/types';

const CATEGORY_OVERLAYS: Record<string, IndicatorKey[]> = {
  Trend: ['ema20', 'ema50', 'ema200', 'volume'],
  Oscillator: ['ema20', 'bollinger', 'volume'],
  Breakout: ['sma50', 'bollinger', 'volume'],
  Volume: ['ema20', 'ema50', 'vwap', 'volume'],
};

export default function StrategyDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { symbol, pair, timeframe, setTimeframe, candles, candlesLoading, candlesError, reloadCandles, status } = useApp();
  const [showZones, setShowZones] = useState(true);
  const [showMarkers, setShowMarkers] = useState(true);

  const strategy = useMemo(() => {
    if (!id) return undefined;
    return getStrategyById(id) ?? getStrategyByNumber(Number(id));
  }, [id]);

  const run = useMemo(() => {
    if (!strategy || candles.length < 30) return null;
    try {
      return runStrategy(strategy, candles);
    } catch {
      return null;
    }
  }, [strategy, candles]);

  const backtest = useMemo(() => {
    if (!strategy || candles.length < 100) return null;
    try {
      return runBacktest(strategy, candles, { pipSize: pair.pipSize, spreadPips: pair.group === 'exotic' ? 2.5 : 1.0 });
    } catch {
      return null;
    }
  }, [strategy, candles, pair]);

  if (!strategy) {
    return (
      <div className="stack">
        <Empty title="Strategy not found">The strategy you requested does not exist. Choose one of the 30 strategy cards instead.</Empty>
        <div>
          <Link to="/strategies" className="btn btn-gold">
            ← Back to all strategies
          </Link>
        </div>
      </div>
    );
  }

  const setup = run?.setup ?? null;
  const zones: Zone[] = showZones ? run?.zones ?? [] : [];
  const markers = showMarkers ? run?.markers ?? [] : [];
  const digits = pair.digits;
  const overlays = CATEGORY_OVERLAYS[strategy.category] ?? ['ema20', 'ema50', 'volume'];

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <div className="row small mute" style={{ marginBottom: 6 }}>
            <Link to="/strategies" className="crumb">
              ← All 30 strategies
            </Link>
            <span>/</span>
            <span>#{strategy.number}</span>
          </div>
          <h1 className="page-title">
            <span className="strategy-num" style={{ marginRight: 10 }}>
              {String(strategy.number).padStart(2, '0')}
            </span>
            {strategy.name}
          </h1>
          <p className="page-sub">{strategy.description}</p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
          <span className="pill pill-gold">{strategy.category}</span>
          <span className="pill">{strategy.riskProfile} risk</span>
        </div>
      </div>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className="small mute">Timeframe</span>
        <TimeframeSelector value={timeframe} onChange={setTimeframe} />
        <span className="small mute">
          {pair.symbol} · {pair.name}
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/top-down')}>
          Open top-down view →
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/backtest?strategy=${strategy.id}`)}>
          Full backtest →
        </button>
      </div>

      {candlesLoading && candles.length === 0 ? (
        <Spinner label="Loading market data…" />
      ) : candlesError ? (
        <ErrorBox message={`Unable to load market data: ${candlesError}`} onRetry={reloadCandles} />
      ) : (
        <div className="two-col">
          <Card
            title={
              <span className="row" style={{ gap: 8 }}>
                <span>
                  {pair.symbol} · {timeframe}
                </span>
                <DemoFlag isLive={false} />
              </span>
            }
            subtitle={`${strategy.shortName} chart with strategy markers and zones`}
            right={
              <div className="chip-row">
                <button type="button" className={`chip ${showMarkers ? 'active' : ''}`} aria-pressed={showMarkers} onClick={() => setShowMarkers((v) => !v)}>
                  Markers
                </button>
                <button type="button" className={`chip ${showZones ? 'active' : ''}`} aria-pressed={showZones} onClick={() => setShowZones((v) => !v)}>
                  S/R Zones
                </button>
              </div>
            }
          >
            <CandleChart
              candles={candles}
              digits={digits}
              levels={
                setup && setup.actionable
                  ? { entry: setup.entry, stopLoss: setup.stopLoss, takeProfit: setup.takeProfit, direction: setup.direction }
                  : null
              }
              markers={markers}
              zones={zones}
              overlays={overlays}
              timeframe={timeframe}
              height={440}
            />
            <p className="mute small" style={{ marginTop: 10 }}>
              {markers.length} historical signals plotted from this strategy&apos;s own evaluate() logic · {zones.length} swing-based zones.
            </p>
          </Card>

          <div className="stack">
            <Card
              title="Current Setup"
              subtitle={`${strategy.name} · independent calculation`}
              right={setup ? <ActionBadge action={setup.action} /> : undefined}
            >
              {!setup ? (
                <Spinner label="Evaluating strategy…" />
              ) : (
                <div className="stack" style={{ gap: 12 }}>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <span className="pill">{setup.condition}</span>
                    <span className="pill pill-gold">{setup.confidence}% confidence</span>
                    <span className="pill pill-mute">{setup.direction}</span>
                  </div>
                  <div className="conf-bar">
                    <i style={{ width: `${Math.min(100, Math.max(0, setup.confidence))}%` }} />
                  </div>
                  {setup.actionable ? (
                    <dl className="kv">
                      <dt>Entry</dt>
                      <dd>{fmt(setup.entry, digits)}</dd>
                      <dt>Stop loss</dt>
                      <dd>{fmt(setup.stopLoss, digits)}</dd>
                      <dt>Take profit</dt>
                      <dd>{fmt(setup.takeProfit, digits)}</dd>
                      <dt>Risk / reward</dt>
                      <dd>{setup.riskReward !== null ? `${setup.riskReward.toFixed(2)} R` : '—'}</dd>
                      <dt>Trader action</dt>
                      <dd>
                        {setup.action} {pair.symbol} at {fmt(setup.entry, digits)} with SL {fmt(setup.stopLoss, digits)} and TP {fmt(setup.takeProfit, digits)}.
                      </dd>
                    </dl>
                  ) : (
                    <div className="notice notice-tight">
                      <span aria-hidden>⏳</span>
                      <span>
                        <strong>{setup.action}.</strong> {setup.trigger ?? 'The strategy conditions are not met on the current candles. Wait for the trigger before any entry.'}
                      </span>
                    </div>
                  )}
                  {setup.reasons.length > 0 && (
                    <>
                      <div className="strong small">Reasoning</div>
                      <ul className="reason-list">
                        {setup.reasons.map((r, i) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              )}
            </Card>

            <Card title="Methodology" subtitle={strategy.methodology}>
              <dl className="kv">
                <dt>Category</dt>
                <dd>{strategy.category}</dd>
                <dt>Risk profile</dt>
                <dd>{strategy.riskProfile}</dd>
                <dt>Best timeframes</dt>
                <dd>{strategy.bestTimeframes.join(', ')}</dd>
                <dt>Strategy ID</dt>
                <dd className="mono">{strategy.id}</dd>
              </dl>
            </Card>
          </div>
        </div>
      )}

      {setup && setup.metrics.length > 0 && (
        <Card title="Strategy Metrics" subtitle="Primary calculation outputs used by this engine">
          <div className="grid grid-auto">
            {setup.metrics.map((m) => (
              <Stat key={m.label} label={m.label} value={m.value} tone={m.tone ?? 'neutral'} />
            ))}
          </div>
        </Card>
      )}

      <Card
        title="Trading Results (Backtest)"
        subtitle={`Same strategy rules replayed over ${candles.length} ${timeframe} demo candles`}
        right={
          backtest && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate(`/backtest?strategy=${strategy.id}`)}>
              Detailed trade list →
            </button>
          )
        }
      >
        {!backtest ? (
          <Spinner label="Running backtest…" />
        ) : (
          <>
            <div className="stat-grid">
              <Stat label="Trades" value={backtest.stats.trades} />
              <Stat label="Win rate" value={`${backtest.stats.winRate.toFixed(1)}%`} tone={backtest.stats.winRate >= 50 ? 'good' : 'neutral'} sub={`${backtest.stats.wins}W / ${backtest.stats.losses}L`} />
              <Stat label="Profit factor" value={backtest.stats.profitFactor === null ? '—' : backtest.stats.profitFactor.toFixed(2)} tone={backtest.stats.profitFactor !== null && backtest.stats.profitFactor >= 1 ? 'good' : 'bad'} />
              <Stat label="Expectancy" value={`${backtest.stats.expectancyR.toFixed(2)} R`} tone={backtest.stats.expectancyR >= 0 ? 'good' : 'bad'} />
              <Stat label="Net result" value={`${backtest.stats.netR.toFixed(2)} R`} tone={backtest.stats.netR >= 0 ? 'good' : 'bad'} />
              <Stat label="Max drawdown" value={`${backtest.stats.maxDrawdownR.toFixed(2)} R`} tone="bad" />
            </div>
            <p className="mute small" style={{ marginTop: 10 }}>
              Backtests are deterministic replays over simulated demo candles with a {pair.pipSize === 0.01 ? '2.5' : '1.0'} pip spread assumption. Past simulated performance is not indicative of future results.
            </p>
          </>
        )}
      </Card>
    </div>
  );
}
