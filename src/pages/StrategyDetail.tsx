// Independent analysis page for one strategy.
// Simple workflow: selected pair + timeframe chart with the strategy's own
// drawings (entry, SL, TP1-3, S/R, supply/demand, order blocks, FVG, BOS/CHOCH,
// liquidity sweeps) and a compact result panel: BUY / SELL / WAIT /
// CONSOLIDATION / NO SETUP, levels, risk/reward and the reasoning.
// A simple toggle switches between Single Timeframe and Top-Down analysis.

import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import CandleChart, { type ChartLevelSet, type IndicatorKey } from '../components/CandleChart';
import { DrawingControls, DrawingDetails } from '../components/DrawingControls';
import OverallPairSignal from '../components/OverallPairSignal';
import { useOverallPairSignal } from '../hooks/useOverallPairSignal';
import { buildTradeDecision } from '../engine/tradeDecision';
import {
  isValidDecisionLevels,
  normalizeFinalDecision,
  resolveStrategyDecision,
  type StrategyDecisionView,
} from '../engine/decision';
import { ExchangeSelect, SymbolSelect, TimeframeSelector } from '../components/controls';
import { ActionBadge, Card, DemoFlag, Empty, ErrorBox, Spinner, Stat, fmt } from '../components/ui';
import { useApp } from '../state/AppContext';
import { STRATEGIES, getStrategyById, getStrategyByNumber } from '../engine/strategies/registry';
import { runStrategy } from '../engine/analysis';
import {
  allDrawingsVisible,
  buildStrategyAnnotations,
  filterStrategyAnnotations,
  type DrawingVisibility,
} from '../engine/annotations';
import { runBacktest } from '../engine/backtest';
import { analyzeTimeframe } from '../engine/topdown';
import { loadCandles } from '../api/marketCache';
import type { Action, Candle, MaybeNum, TimeframeId } from '../engine/types';

const CATEGORY_OVERLAYS: Record<string, IndicatorKey[]> = {
  Trend: ['ema20', 'ema50', 'ema200', 'volume'],
  Oscillator: ['ema20', 'bollinger', 'volume'],
  Breakout: ['sma50', 'bollinger', 'volume'],
  Volume: ['ema20', 'ema50', 'vwap', 'volume'],
};

const CATEGORIES = ['Trend', 'Oscillator', 'Breakout', 'Volume'] as const;

type ViewMode = 'single' | 'topdown';

interface TfRow {
  timeframe: TimeframeId;
  action: Action;
  actionable: boolean;
  entry: MaybeNum;
  stopLoss: MaybeNum;
  takeProfit: MaybeNum;
  riskReward: MaybeNum;
  condition: string;
  confidence: number;
  bias: Action;
}

function AnalysisLevels({ decision, digits }: { decision: StrategyDecisionView; digits: number }) {
  if (decision.decision === 'WAIT' || !decision.levels) {
    return (
      <div className="notice notice-tight" data-testid="single-strategy-wait">
        <span aria-hidden>⏳</span>
        <span>
          <strong>{decision.decision}.</strong> {decision.waitReason}
        </span>
      </div>
    );
  }
  const levels = decision.levels;
  return (
    <div className="trade-grid" data-testid="single-strategy-levels">
      <div className="trade-cell tone-gold">
        <span>Entry</span>
        <b>{fmt(levels.entry, digits)}</b>
      </div>
      <div className="trade-cell tone-bad">
        <span>Stop Loss</span>
        <b>{fmt(levels.stopLoss, digits)}</b>
      </div>
      <div className="trade-cell tone-good">
        <span>TP1</span>
        <b>{fmt(levels.tp1, digits)}</b>
      </div>
      <div className="trade-cell tone-good">
        <span>TP2</span>
        <b>{fmt(levels.tp2, digits)}</b>
      </div>
      <div className="trade-cell tone-good">
        <span>TP3</span>
        <b>{fmt(levels.tp3, digits)}</b>
      </div>
      <div className="trade-cell tone-blue">
        <span>Risk : Reward</span>
        <b>{levels.riskReward.toFixed(2)} R</b>
      </div>
    </div>
  );
}

export default function StrategyDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { symbol, setInstrument, exchange, pair, timeframe, setTimeframe, candles, candlesLoading, candlesError, reloadCandles, candleSource, candleProvenance } = useApp();
  const live = candleSource === 'LIVE' && candleProvenance?.isLive === true;
  const latest = candleProvenance?.latestCandleAt
    ? new Date(candleProvenance.latestCandleAt).toLocaleString()
    : 'unavailable';
  const [visibility, setVisibility] = useState<DrawingVisibility>(allDrawingsVisible);
  const drawingsOn = Object.values(visibility).some(Boolean);
  const [mode, setMode] = useState<ViewMode>('single');
  const [byTf, setByTf] = useState<Partial<Record<TimeframeId, Candle[]>>>({});
  const [tdLoading, setTdLoading] = useState(false);
  const [tdError, setTdError] = useState<string | null>(null);
  const [tdTick, setTdTick] = useState(0);
  const overallState = useOverallPairSignal();
  const { signal: overallSignal } = overallState;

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

  const annotations = useMemo(() => {
    if (!strategy || !run || candles.length < 30) return null;
    try {
      return buildStrategyAnnotations(strategy, candles, run, { timeframe });
    } catch {
      return null;
    }
  }, [strategy, run, candles, timeframe]);

  const backtest = useMemo(() => {
    if (!strategy || candles.length < 100) return null;
    try {
      return runBacktest(strategy, candles, { pipSize: pair.pipSize, spreadPips: pair.group === 'exotic' ? 2.5 : 1.0 });
    } catch {
      return null;
    }
  }, [strategy, candles, pair]);

  // Multi-timeframe data is loaded only when the Top-Down view is requested.
  useEffect(() => {
    if (mode !== 'topdown') return;
    let alive = true;
    setTdLoading(true);
    setTdError(null);
    const order: TimeframeId[] = ['M30', 'H1', 'H4', 'D1', 'W1'];
    Promise.all(order.map((tf) => loadCandles(symbol, tf, 320).then((p) => [tf, p.candles] as const)))
      .then((entries) => {
        if (!alive) return;
        const map: Partial<Record<TimeframeId, Candle[]>> = {};
        for (const [tf, c] of entries) map[tf] = c;
        setByTf(map);
        setTdLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setTdError(err instanceof Error ? err.message : 'Unable to load multi-timeframe candles');
        setTdLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [mode, symbol, tdTick]);

  const topDownRows = useMemo<TfRow[]>(() => {
    if (!strategy || mode !== 'topdown') return [];
    const order: TimeframeId[] = ['W1', 'D1', 'H4', 'H1', 'M30'];
    const rows: TfRow[] = [];
    for (const tf of order) {
      const c = byTf[tf];
      if (!c || c.length < 30) continue;
      try {
        const res = runStrategy(strategy, c).setup;
        const bias = analyzeTimeframe(tf, c).signal;
        rows.push({
          timeframe: tf,
          action: res.action,
          actionable: res.actionable,
          entry: res.entry,
          stopLoss: res.stopLoss,
          takeProfit: res.takeProfit,
          riskReward: res.riskReward,
          condition: res.condition,
          confidence: res.confidence,
          bias,
        });
      } catch {
        /* skip timeframe if engine errors on this series */
      }
    }
    return rows;
  }, [strategy, mode, byTf]);

  if (!strategy) {
    return (
      <div className="stack">
        <Empty title="Strategy not found">The strategy you requested does not exist. Choose one of the {STRATEGIES.length} strategy cards instead.</Empty>
        <div>
          <Link to="/strategies" className="btn btn-gold">
            ← Back to all strategies
          </Link>
        </div>
      </div>
    );
  }

  const setup = run?.setup ?? null;
  const shown = useMemo(
    () => (annotations ? filterStrategyAnnotations(annotations, visibility) : null),
    [annotations, visibility]
  );
  const levels = shown?.levels ?? null;
  const decisionView = resolveStrategyDecision(setup, levels);
  const chartLevels = decisionView.levels && levels ? { ...levels, ...decisionView.levels } : null;
  const zones = shown?.zones ?? [];
  const markers = shown?.markers ?? [];
  const structures = shown?.structures ?? [];
  const legend = shown?.legend ?? [];

  const overallDecision = useMemo(() => (overallSignal ? buildTradeDecision(overallSignal) : null), [overallSignal]);
  const overallLevelSets = useMemo<ChartLevelSet[]>(() => {
    const lv = overallDecision?.levels;
    if (!drawingsOn || !lv || (overallDecision.action !== 'BUY' && overallDecision.action !== 'SELL')) return [];
    return [
      {
        tag: 'RM',
        color: '#eaf6ff',
        levels: {
          entry: lv.entry,
          stopLoss: lv.stopLoss,
          takeProfit: lv.tp1,
          tp1: lv.tp1,
          tp2: lv.tp2,
          tp3: lv.tp3,
          direction: overallDecision.action === 'BUY' ? 'long' : 'short',
          tag: 'RM OVERALL',
        },
      },
    ];
  }, [drawingsOn, overallDecision]);
  const digits = pair.digits;
  const overlays = CATEGORY_OVERLAYS[strategy.category] ?? ['ema20', 'ema50', 'volume'];
  const loadingPair = candlesLoading && candles.length === 0;

  // Quick strategy switcher, grouped by category, updates the chart immediately.
  const switchStrategy = (nextId: string) => navigate(`/strategies/${nextId}`);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <div className="row small mute" style={{ marginBottom: 6 }}>
            <Link to="/strategies" className="crumb">
              ← All {STRATEGIES.length} strategies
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
          <p className="page-sub">
            {pair.symbol} · {timeframe} · {strategy.category} · {strategy.riskProfile} risk · {live ? 'LIVE' : 'DEMO'} candles
          </p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
        </div>
      </div>

      <Card className="picker-bar" pad={false}>
        <div className="quick-controls">
          <div className="control-group">
            <span className="control-label">Pair</span>
            <SymbolSelect value={symbol} exchange={exchange} onChange={(s, ex) => setInstrument(s, ex)} label="" />
            <ExchangeSelect symbol={symbol} />
          </div>
          <div className="control-group">
            <span className="control-label">Strategy</span>
            <select
              className="quick-select"
              aria-label="Switch strategy"
              value={strategy.id}
              onChange={(e) => switchStrategy(e.target.value)}
            >
              {CATEGORIES.map((cat) => (
                <optgroup key={cat} label={cat}>
                  {STRATEGIES.filter((s) => s.category === cat).map((s) => (
                    <option key={s.id} value={s.id}>
                      {String(s.number).padStart(2, '0')} · {s.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="control-group">
            <span className="control-label">Timeframe</span>
            <TimeframeSelector value={timeframe} onChange={setTimeframe} />
          </div>
        </div>
        <div className="mode-switch" role="group" aria-label="Analysis view">
          <button
            type="button"
            className={`mode-btn ${mode === 'single' ? 'active' : ''}`}
            aria-pressed={mode === 'single'}
            onClick={() => setMode('single')}
          >
            Single Timeframe
          </button>
          <button
            type="button"
            className={`mode-btn ${mode === 'topdown' ? 'active' : ''}`}
            aria-pressed={mode === 'topdown'}
            onClick={() => setMode('topdown')}
          >
            Top-Down Analysis
          </button>
          <button
            type="button"
            className={`mode-btn ${drawingsOn ? 'active' : ''}`}
            aria-pressed={drawingsOn}
            onClick={() => setVisibility(drawingsOn ? { ...allDrawingsVisible(), bos: false, choch: false, fvgBullish: false, fvgBearish: false, supply: false, demand: false, orderBlock: false, liquiditySweep: false, sr: false, levels: false } : allDrawingsVisible())}
          >
            {drawingsOn ? 'Drawings ON' : 'Drawings OFF'}
          </button>
        </div>
      </Card>

      {loadingPair ? (
        <Spinner label={`Loading ${symbol} ${timeframe} candles…`} />
      ) : candlesError ? (
        <ErrorBox message={`Unable to load market data: ${candlesError}`} onRetry={reloadCandles} />
      ) : candles.length < 30 ? (
        <Spinner label="Preparing candles for analysis…" />
      ) : (
        <>
          <Card
            title={
              <span className="row" style={{ gap: 8 }}>
                <span>
                  {pair.symbol} · {timeframe}
                </span>
                <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
              </span>
            }
            subtitle={`${strategy.shortName} drawings on the chart`}
          >
            <CandleChart
              candles={candles}
              digits={digits}
              levels={chartLevels}
              levelSets={overallLevelSets}
              markers={markers}
              zones={zones}
              structures={structures}
              overlays={overlays}
              timeframe={timeframe}
              height={460}
            />
            <DrawingControls visibility={visibility} onChange={setVisibility} />
            <DrawingDetails structures={structures} zones={zones} digits={digits} title="Strategy drawings" />
            <div className="drawing-legend" aria-label="Drawings shown on this chart">
              {legend.length === 0 ? (
                <span className="mute small">No drawings are supported by the current analysis for this strategy.</span>
              ) : (
                legend.map((item) => (
                  <span className="drawing-tag" key={item}>
                    {item}
                  </span>
                ))
              )}
            </div>
          </Card>

          <OverallPairSignal compact state={overallState} />

          <Card
            title="Strategy Analysis"
            subtitle={`${strategy.name} · ${pair.symbol} · ${timeframe} · ${live ? 'LIVE' : 'DEMO'} candles`}
            right={setup ? <span data-testid="single-strategy-decision"><ActionBadge action={decisionView.decision} size="lg" /></span> : undefined}
          >
            {!setup ? (
              <Spinner label="Evaluating strategy…" />
            ) : (
              <div className="stack" style={{ gap: 12 }}>
                <div className="source-strip" data-testid="single-strategy-source">
                  <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
                  <span>
                    {pair.symbol} · {timeframe} · {live ? 'Validated LIVE candles' : 'DEMO candles'} · Latest candle {latest}
                  </span>
                </div>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <span className="pill">{setup.condition}</span>
                  <span className="pill pill-gold">{setup.confidence}% confidence</span>
                  <span className="pill pill-mute">{setup.direction}</span>
                  {setup.action !== decisionView.decision && (
                    <span className="pill pill-mute">Engine state: {setup.action}</span>
                  )}
                </div>
                <AnalysisLevels decision={decisionView} digits={digits} />
                {setup.reasons.length > 0 && (
                  <div>
                    <div className="strong small" style={{ marginBottom: 6 }}>
                      Supporting evidence and why this result
                    </div>
                    <ul className="reason-list">
                      {setup.reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </Card>

          {mode === 'topdown' && (
            <Card
              title="Top-Down Analysis"
              subtitle={`${strategy.shortName} evaluated on higher and lower timeframes for ${pair.symbol}`}
              right={
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTdTick((k) => k + 1)}>
                  Refresh
                </button>
              }
            >
              {tdLoading ? (
                <Spinner label="Loading timeframes…" />
              ) : tdError ? (
                <ErrorBox message={tdError} onRetry={() => setTdTick((k) => k + 1)} />
              ) : topDownRows.length === 0 ? (
                <Empty title="No multi-timeframe results">Candles for the higher timeframes are not available right now.</Empty>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>TF</th>
                        <th>Final decision</th>
                        <th>Entry</th>
                        <th>Stop Loss</th>
                        <th>TP</th>
                        <th>R:R</th>
                        <th>Condition</th>
                        <th>Bias</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topDownRows.map((r) => {
                        const finalAction = normalizeFinalDecision(r.action);
                        const tdLevels = r.actionable && isValidDecisionLevels(
                          finalAction,
                          { entry: r.entry, stopLoss: r.stopLoss, tp1: r.takeProfit, tp2: r.takeProfit, tp3: r.takeProfit },
                          r.riskReward
                        )
                          ? { entry: r.entry as number, stopLoss: r.stopLoss as number, takeProfit: r.takeProfit as number, riskReward: r.riskReward as number }
                          : null;
                        return (
                          <tr key={r.timeframe}>
                            <td className="mono">
                              <button
                                type="button"
                                className={`chip ${r.timeframe === timeframe ? 'active' : ''}`}
                                onClick={() => {
                                  setTimeframe(r.timeframe);
                                  setMode('single');
                                }}
                              >
                                {r.timeframe}
                              </button>
                            </td>
                            <td>
                              <ActionBadge action={finalAction} size="sm" />
                            </td>
                            <td className="mono">{tdLevels ? fmt(tdLevels.entry, digits) : '—'}</td>
                            <td className="mono">{tdLevels ? fmt(tdLevels.stopLoss, digits) : '—'}</td>
                            <td className="mono">{tdLevels ? fmt(tdLevels.takeProfit, digits) : '—'}</td>
                            <td className="mono">{tdLevels ? `${tdLevels.riskReward.toFixed(2)} R` : '—'}</td>
                            <td>{r.condition}</td>
                            <td>
                              <span className={`pill ${r.bias === 'BUY' ? 'pill-buy' : r.bias === 'SELL' ? 'pill-sell' : 'pill-mute'}`}>{r.bias}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          )}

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
                  Backtests are deterministic replays over simulated demo candles. Past simulated performance is not indicative of future results.
                </p>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
