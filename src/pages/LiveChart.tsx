// Live Chart page: full-size interactive chart with timeframe switching,
// indicator toggles, strategy-driven entry/stop/target lines, BUY/SELL markers
// and support/resistance zones. Reserved for live provider data (data mode is
// read from the market status API and clearly flagged in the UI).

import { useMemo, useState } from 'react';
import CandleChart, { defaultOverlays, type ChartLevels, type ChartLevelSet, type IndicatorKey } from '../components/CandleChart';
import OverallPairSignal from '../components/OverallPairSignal';
import { useOverallPairSignal } from '../hooks/useOverallPairSignal';
import { buildTradeDecision } from '../engine/tradeDecision';
import { ExchangeSelect, SymbolSelect, TimeframeSelector } from '../components/controls';
import { ActionBadge, Card, DemoFlag, ErrorBox, Spinner } from '../components/ui';
import { useApp } from '../state/AppContext';
import { STRATEGIES, getStrategyById } from '../engine/strategies/registry';
import { runStrategy } from '../engine/analysis';
import { analyzeTimeframe } from '../engine/topdown';
import type { Zone } from '../engine/types';

const OVERLAYS: { key: IndicatorKey; label: string }[] = [
  { key: 'ema20', label: 'EMA 20' },
  { key: 'ema50', label: 'EMA 50' },
  { key: 'ema200', label: 'EMA 200' },
  { key: 'sma50', label: 'SMA 50' },
  { key: 'vwap', label: 'VWAP' },
  { key: 'bollinger', label: 'Bollinger' },
  { key: 'volume', label: 'Volume' },
];

export default function LiveChart() {
  const { symbol, setInstrument, exchange, pair, timeframe, setTimeframe, candles, candlesLoading, candlesError, reloadCandles, status } = useApp();
  const [overlays, setOverlays] = useState<IndicatorKey[]>(() => defaultOverlays());
  const [strategyId, setStrategyId] = useState<string>('auto');
  const [showMarkers, setShowMarkers] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [showLevels, setShowLevels] = useState(true);
  const overallState = useOverallPairSignal();
  const { signal: overallSignal } = overallState;

  const bias = useMemo(() => (candles.length ? analyzeTimeframe(timeframe, candles) : null), [candles, timeframe]);

  const selected = strategyId === 'auto' ? null : getStrategyById(strategyId) ?? null;

  const run = useMemo(() => {
    if (!selected || candles.length < 30) return null;
    try {
      return runStrategy(selected, candles);
    } catch {
      return null;
    }
  }, [selected, candles]);

  const levels: ChartLevels | null = useMemo(() => {
    if (!showLevels) return null;
    if (run) return { entry: run.setup.entry, stopLoss: run.setup.stopLoss, takeProfit: run.setup.takeProfit, direction: run.setup.direction };
    if (bias) return { entry: bias.entry, stopLoss: bias.stopLoss, takeProfit: bias.takeProfit, direction: bias.direction };
    return null;
  }, [run, bias, showLevels]);

  const overallDecision = useMemo(() => (overallSignal ? buildTradeDecision(overallSignal) : null), [overallSignal]);
  const overallLevelSets = useMemo<ChartLevelSet[]>(() => {
    const lv = overallDecision?.levels;
    if (!showLevels || !lv || (overallDecision.action !== 'BUY' && overallDecision.action !== 'SELL')) return [];
    return [
      {
        tag: 'RM',
        color: '#eaf6ff',
        levels: {
          entry: lv.entry,
          stopLoss: lv.stopLoss,
          takeProfit: lv.takeProfit,
          tp1: lv.tp1,
          tp2: lv.tp2,
          tp3: lv.tp3,
          direction: overallDecision.action === 'BUY' ? 'long' : 'short',
          tag: 'RM OVERALL',
        },
      },
    ];
  }, [showLevels, overallDecision]);

  const markers = useMemo(() => (showMarkers && run ? run.markers : []), [showMarkers, run]);
  const zones: Zone[] = useMemo(() => (showZones ? (run?.zones ?? []) : []), [showZones, run]);

  const q = { entry: levels?.entry ?? null, sl: levels?.stopLoss ?? null, tp: levels?.takeProfit ?? null };
  const digits = pair.digits;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Live <span>Chart</span>
          </h1>
          <p className="page-sub">Interactive candlestick terminal: scroll or pinch to zoom, drag to pan, crosshair for OHLC. Data source is flagged below.</p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={reloadCandles}>
            Refresh candles
          </button>
        </div>
      </div>

      {!status?.liveConnected && (
        <div className="notice">
          <span aria-hidden>ℹ</span>
          <span>
            <strong>Demo candles.</strong> Live market-data integration slot is ready (<code className="mono">/api/live/candles</code>) but no provider is connected. These candles are simulated, not live quotes.
          </span>
        </div>
      )}

      <Card
        title={
          <span className="row" style={{ gap: 8 }}>
            <span>{pair.symbol}</span>
            <span className="mute small">{pair.name}</span>
            <span className="pill pill-mute">{pair.group}</span>
          </span>
        }
        subtitle={`${timeframe} timeframe · ${candles.length} candles`}
        right={<TimeframeSelector value={timeframe} onChange={setTimeframe} />}
      >
        <div className="row" style={{ marginBottom: 10, alignItems: 'flex-end' }}>
          <div style={{ minWidth: 210 }}>
            <SymbolSelect value={symbol} exchange={exchange} onChange={(s, ex) => setInstrument(s, ex)} />
            <ExchangeSelect symbol={symbol} />
          </div>
          <label className="field" style={{ minWidth: 230, flex: 1 }}>
            <span className="field-label">Overlay levels &amp; markers from</span>
            <select value={strategyId} onChange={(e) => setStrategyId(e.target.value)} aria-label="Strategy for chart overlays">
              <option value="auto">Top-down timeframe bias (default)</option>
              {STRATEGIES.map((s) => (
                <option key={s.id} value={s.id}>
                  #{s.number} · {s.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <details className="chart-toolbar" open>
          <summary>Indicators &amp; drawings</summary>
          <div className="chip-row" style={{ marginTop: 8 }} role="group" aria-label="Chart overlays">
          {OVERLAYS.map((o) => (
            <button
              key={o.key}
              type="button"
              className={`chip ${overlays.includes(o.key) ? 'active' : ''}`}
              aria-pressed={overlays.includes(o.key)}
              onClick={() => setOverlays((p) => (p.includes(o.key) ? p.filter((x) => x !== o.key) : [...p, o.key]))}
            >
              {o.label}
            </button>
          ))}
          <span className="mute small" style={{ alignSelf: 'center' }}>|</span>
          <button type="button" className={`chip ${showLevels ? 'active' : ''}`} aria-pressed={showLevels} onClick={() => setShowLevels((v) => !v)}>
            Entry / SL / TP
          </button>
          <button type="button" className={`chip ${showMarkers ? 'active' : ''}`} aria-pressed={showMarkers} onClick={() => setShowMarkers((v) => !v)} disabled={strategyId === 'auto'}>
            Buy / Sell markers
          </button>
          <button type="button" className={`chip ${showZones ? 'active' : ''}`} aria-pressed={showZones} onClick={() => setShowZones((v) => !v)} disabled={strategyId === 'auto'}>
            S/R Zones
          </button>
          </div>
        </details>

        {candlesLoading && candles.length === 0 ? (
          <Spinner label="Loading candles…" />
        ) : candlesError ? (
          <ErrorBox message={`Unable to load market data: ${candlesError}`} onRetry={reloadCandles} />
        ) : (
          <CandleChart
            candles={candles}
            digits={digits}
            levels={levels}
            levelSets={overallLevelSets}
            markers={markers}
            zones={zones}
            overlays={overlays}
            timeframe={timeframe}
            height={540}
          />
        )}
      </Card>

      <OverallPairSignal compact state={overallState} />

      <div className="two-col-even">
        <Card
          title={selected ? `Strategy #${selected.number} · ${selected.name}` : `${timeframe} Top-Down Timeframe Bias`}
          subtitle={selected ? selected.description : 'EMA / ADX / RSI bias engine for the selected timeframe'}
        >
          {selected && run ? (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row-between">
                <div className="row">
                  <ActionBadge action={run.setup.action} />
                  <span className="pill">{run.setup.condition}</span>
                  <span className="pill pill-gold">{run.setup.confidence}% confidence</span>
                </div>
                <span className="mute small">{selected.category} · {selected.riskProfile}</span>
              </div>
              <dl className="kv">
                <dt>Entry</dt>
                <dd>{q.entry !== null ? q.entry.toFixed(digits) : '—'}</dd>
                <dt>Stop loss</dt>
                <dd>{q.sl !== null ? q.sl.toFixed(digits) : '—'}</dd>
                <dt>Take profit</dt>
                <dd>{q.tp !== null ? q.tp.toFixed(digits) : '—'}</dd>
                <dt>Risk / reward</dt>
                <dd>{run.setup.riskReward !== null ? `${run.setup.riskReward.toFixed(2)} R` : '—'}</dd>
              </dl>
              <ul className="reason-list">
                {run.setup.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              {run.setup.trigger && <p className="small mute">Trigger: {run.setup.trigger}</p>}
            </div>
          ) : bias ? (
            <div className="stack" style={{ gap: 10 }}>
              <div className="row">
                <ActionBadge action={bias.signal} />
                <span className="pill">{bias.condition}</span>
                <span className="pill pill-gold">{bias.confidence}% confidence</span>
                <span className="pill pill-mute">{bias.trend}</span>
              </div>
              <dl className="kv">
                <dt>Entry</dt>
                <dd>{bias.entry !== null ? bias.entry.toFixed(digits) : '—'}</dd>
                <dt>Stop loss</dt>
                <dd>{bias.stopLoss !== null ? bias.stopLoss.toFixed(digits) : '—'}</dd>
                <dt>Take profit</dt>
                <dd>{bias.takeProfit !== null ? bias.takeProfit.toFixed(digits) : '—'}</dd>
                <dt>Risk / reward</dt>
                <dd>{bias.riskReward !== null ? `${bias.riskReward.toFixed(2)} R` : '—'}</dd>
                <dt>ADX / RSI</dt>
                <dd>{bias.adx !== null ? bias.adx.toFixed(1) : '—'} / {bias.rsi !== null ? bias.rsi.toFixed(1) : '—'}</dd>
              </dl>
              <ul className="reason-list">
                {bias.reasons.map((r: string, i: number) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          ) : (
            <Spinner label="Analysing…" />
          )}
        </Card>

        <Card title="Chart Legend & Integration Slot" subtitle="How to read this chart">
          <ul className="reason-list">
            <li>
              <strong>Entry</strong> (gold dashed), <strong>Stop loss</strong> (rose) and <strong>Take profit</strong> (teal) lines are plotted on the price axis when an
              actionable setup, or a timeframe bias level, exists.
            </li>
            <li>
              <strong>Buy / Sell markers</strong> are historical bar-by-bar evaluations produced by the selected strategy engine's own rule logic.
            </li>
            <li>
              <strong>Support / Resistance zones</strong> are swing-based zones detected around recent price action.
            </li>
            <li>
              <strong>Indicators</strong>: EMA 20/50/200, SMA 50, rolling VWAP (20) and Bollinger Bands (20, 2), plus volume histogram.
            </li>
            <li>
              <strong>Live data slot</strong>: when a provider is connected the same chart renders live candles with the <em>LIVE DATA</em> badge; nothing else changes.
            </li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
