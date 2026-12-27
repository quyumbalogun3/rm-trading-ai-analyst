// Main dashboard: branding, market overview cards, currency pair search,
// major/minor/exotic watchlist, selected pair info, timeframe selector and a
// live interactive chart with indicators, levels, markers and S/R zones.

import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import CandleChart, { defaultOverlays, type IndicatorKey } from '../components/CandleChart';
import { SymbolSelect, TimeframeSelector } from '../components/controls';
import { ActionBadge, Card, DemoFlag, ErrorBox, Stat, Spinner, fmt } from '../components/ui';
import { useApp } from '../state/AppContext';
import { STRATEGIES } from '../engine/strategies/registry';
import { runAllStrategies, runStrategy, countActions } from '../engine/analysis';
import { analyzeTimeframe } from '../engine/topdown';
import { GROUP_LABELS, getPairsByGroup, FEATURED_SYMBOLS } from '../../shared/pairs.js';
import { TIMEFRAMES } from '../../shared/timeframes.js';
import type { Zone } from '../engine/types';

const OVERLAY_OPTIONS: { key: IndicatorKey; label: string }[] = [
  { key: 'ema20', label: 'EMA 20' },
  { key: 'ema50', label: 'EMA 50' },
  { key: 'ema200', label: 'EMA 200' },
  { key: 'sma50', label: 'SMA 50' },
  { key: 'vwap', label: 'VWAP' },
  { key: 'bollinger', label: 'Bollinger' },
  { key: 'volume', label: 'Volume' },
];

export default function Dashboard() {
  const {
    symbol,
    setSymbol,
    pair,
    timeframe,
    setTimeframe,
    candles,
    candlesLoading,
    candlesError,
    reloadCandles,
    quotes,
    ensureQuotes,
    status,
    statusError,
    settings,
  } = useApp();
  const navigate = useNavigate();
  const [overlays, setOverlays] = useState<IndicatorKey[]>(() => defaultOverlays());
  const [groupTab, setGroupTab] = useState<'major' | 'minor' | 'exotic'>('major');
  const [showZones, setShowZones] = useState(true);

  const groupPairs = getPairsByGroup(groupTab) as { symbol: string; name: string; digits: number; group: string }[];

  useEffect(() => {
    ensureQuotes(FEATURED_SYMBOLS as string[]);
    ensureQuotes(groupPairs.map((p) => p.symbol));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupTab, ensureQuotes, symbol]);

  const tfAnalysis = useMemo(() => (candles.length ? analyzeTimeframe(timeframe, candles) : null), [candles, timeframe]);

  // Run all 30 strategy engines for the selected pair/timeframe.
  const batch = useMemo(() => {
    if (candles.length < 60) return [];
    try {
      return runAllStrategies(STRATEGIES, candles);
    } catch {
      return [];
    }
  }, [candles]);

  const actionCounts = useMemo(() => countActions(batch), [batch]);

  // Primary setup = highest-confidence actionable strategy, else the highest confidence overall.
  const primary = useMemo(() => {
    if (candles.length < 60 || batch.length === 0) return null;
    const actionable = batch.filter((b) => b.setup.actionable).sort((a, b) => b.setup.confidence - a.setup.confidence);
    const top = actionable[0] ?? [...batch].sort((a, b) => b.setup.confidence - a.setup.confidence)[0];
    if (!top) return null;
    try {
      const run = runStrategy(top.strategy, candles);
      return { strategy: top.strategy, setup: top.setup, run };
    } catch {
      return { strategy: top.strategy, setup: top.setup, run: null };
    }
  }, [batch, candles]);

  const levels = useMemo(() => {
    if (primary?.setup.actionable) {
      return { entry: primary.setup.entry, stopLoss: primary.setup.stopLoss, takeProfit: primary.setup.takeProfit, direction: primary.setup.direction };
    }
    if (tfAnalysis?.entry !== null && tfAnalysis?.entry !== undefined) {
      return { entry: tfAnalysis.entry, stopLoss: tfAnalysis.stopLoss, takeProfit: tfAnalysis.takeProfit, direction: tfAnalysis.direction };
    }
    return null;
  }, [primary, tfAnalysis]);

  const zones: Zone[] = useMemo(() => (showZones ? primary?.run?.zones ?? [] : []), [primary, showZones]);
  const markers = primary?.run?.markers ?? [];
  const q = quotes[symbol];

  const toggleOverlay = (k: IndicatorKey) => {
    setOverlays((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  };

  const tfLabel = (TIMEFRAMES as { id: string; name: string }[]).find((t) => t.id === timeframe)?.name ?? timeframe;

  return (
    <div className="stack">
      <section className="hero">
        <div>
          <div className="hero-brand">
            <span className="brand-mark" aria-hidden>RM</span>
            <div>
              <h1 className="hero-title">
                RM TRADING <em>AI ANALYST</em>
              </h1>
              <p className="hero-sub">Forex market terminal with 30 independent strategy engines, multi-timeframe top-down analysis and risk tools.</p>
            </div>
          </div>
          <div className="hero-badges">
            <span className="pill pill-gold">30 Strategy Engines</span>
            <span className="pill">8 Timeframes</span>
            <span className="pill">38 Pairs</span>
            <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
            {statusError && <span className="pill pill-red">Status API unreachable</span>}
          </div>
        </div>
        <div className="hero-right">
          <span className="mute small">Account balance</span>
          <strong style={{ fontSize: 20 }} className="mono">
            {fmt(settings.accountBalance, 2)} {settings.accountCurrency}
          </strong>
          <button type="button" className="btn btn-gold btn-sm" onClick={() => navigate('/analyse-all')}>
            Analyse all 30 strategies →
          </button>
        </div>
      </section>

      <div className="notice">
        <span aria-hidden>ℹ</span>
        <span>
          <strong>{status?.liveConnected ? 'Live market data connected.' : 'Demo data mode — '}</strong>
          {status?.liveConnected
            ? status.notice
            : 'candles and quotes are deterministically simulated and flagged as DEMO, not live market prices or trading signals. Real-money trade execution is not implemented.'}
        </span>
      </div>

      {/* Market overview cards */}
      <Card
        title="Forex Market Overview"
        subtitle="Major currency pairs · current session snapshot"
        right={<span className="row"><DemoFlag isLive={false} /> <button type="button" className="btn btn-ghost btn-sm" onClick={reloadCandles}>Refresh</button></span>}
      >
        <div className="grid grid-3">
          {(FEATURED_SYMBOLS as string[]).map((sym) => {
            const info = getPairsByGroup('major').find((p: { symbol: string }) => p.symbol === sym) as
              | { symbol: string; name: string; digits: number }
              | undefined;
            if (!info) return null;
            const quote = quotes[sym];
            const dir = quote ? (quote.change > 0 ? 'up' : quote.change < 0 ? 'down' : 'flat') : 'flat';
            return (
              <button
                key={sym}
                type="button"
                className={`pair-card ${sym === symbol ? 'selected' : ''}`}
                onClick={() => setSymbol(sym)}
              >
                <div className="pair-card-top">
                  <div>
                    <div className="pair-symbol">{info.symbol}</div>
                    <div className="pair-name">{info.name}</div>
                  </div>
                  {sym === symbol && <span className="pill pill-gold">Selected</span>}
                </div>
                <div className="pair-meta">
                  <span className="pair-price">{quote ? quote.last.toFixed(info.digits) : '—'}</span>
                  {quote ? (
                    <span className={dir}>
                      {quote.change >= 0 ? '+' : ''}
                      {quote.changePct.toFixed(2)}%
                    </span>
                  ) : (
                    <span className="mute">loading…</span>
                  )}
                </div>
                {quote && (
                  <div className="pair-meta small mute">
                    <span>H {quote.high.toFixed(info.digits)}</span>
                    <span>L {quote.low.toFixed(info.digits)}</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      <div className="two-col">
        {/* Chart column */}
        <div className="stack">
          <Card
            title={
              <span className="row" style={{ gap: 8 }}>
                <span>{pair.symbol}</span>
                <span className="mute small">{pair.name}</span>
                <DemoFlag isLive={false} />
              </span>
            }
            subtitle={`${timeframe} · ${tfLabel} · ${candles.length} candles`}
            right={<TimeframeSelector value={timeframe} onChange={setTimeframe} />}
          >
            <div className="row" style={{ marginBottom: 10 }}>
              <div className="chip-row" role="group" aria-label="Chart indicators">
                {OVERLAY_OPTIONS.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    className={`chip ${overlays.includes(o.key) ? 'active' : ''}`}
                    aria-pressed={overlays.includes(o.key)}
                    onClick={() => toggleOverlay(o.key)}
                  >
                    {o.label}
                  </button>
                ))}
                <button type="button" className={`chip ${showZones ? 'active' : ''}`} aria-pressed={showZones} onClick={() => setShowZones((v) => !v)}>
                  S/R Zones
                </button>
              </div>
            </div>

            {candlesLoading && candles.length === 0 ? (
              <Spinner label="Loading candles…" />
            ) : candlesError ? (
              <ErrorBox message={`Unable to load market data: ${candlesError}`} onRetry={reloadCandles} />
            ) : candles.length === 0 ? (
              <Spinner label="No candles returned" />
            ) : (
              <CandleChart
                candles={candles}
                digits={pair.digits}
                levels={levels}
                markers={markers}
                zones={zones}
                overlays={overlays}
                timeframe={timeframe}
                height={440}
              />
            )}

            <div className="row small mute" style={{ marginTop: 10 }}>
              <span>
                Levels: {primary?.setup.actionable ? `${primary.strategy.shortName} (strategy #${primary.strategy.number})` : 'top-down timeframe bias'}
              </span>
              <span>·</span>
              <span>{markers.length} historical markers</span>
              <span>·</span>
              <span>{zones.length} support/resistance zones</span>
            </div>
          </Card>

          <Card
            title="Selected Currency Pair"
            subtitle={`${pair.symbol} · ${pair.base} vs ${pair.quote}`}
            right={<button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/chart')}>Open full chart →</button>}
          >
            <div className="stat-grid">
              <Stat label="Last (demo)" value={q ? q.last.toFixed(pair.digits) : '—'} tone={q && q.change >= 0 ? 'good' : q ? 'bad' : 'neutral'} sub={q ? `${q.change >= 0 ? '+' : ''}${q.changePct.toFixed(2)}% session` : undefined} />
              <Stat label="Session High" value={q ? q.high.toFixed(pair.digits) : '—'} />
              <Stat label="Session Low" value={q ? q.low.toFixed(pair.digits) : '—'} />
              <Stat label="Pip Size" value={String(pair.pipSize)} sub={`${pair.digits} decimals`} />
              <Stat label="Pair Group" value={pair.group.toUpperCase()} sub={pair.name} tone="gold" />
              <Stat
                label={`${timeframe} Bias`}
                value={tfAnalysis ? <ActionBadge action={tfAnalysis.signal} size="sm" /> : '—'}
                sub={tfAnalysis ? `${tfAnalysis.condition} · ${tfAnalysis.confidence}% conf.` : undefined}
              />
            </div>

            {tfAnalysis && (
              <div className="grid grid-2" style={{ marginTop: 12 }}>
                <div>
                  <dl className="kv">
                    <dt>Reference entry</dt>
                    <dd>{tfAnalysis.entry !== null ? tfAnalysis.entry.toFixed(pair.digits) : '—'}</dd>
                    <dt>Stop loss</dt>
                    <dd>{tfAnalysis.stopLoss !== null ? tfAnalysis.stopLoss.toFixed(pair.digits) : '—'}</dd>
                    <dt>Take profit</dt>
                    <dd>{tfAnalysis.takeProfit !== null ? tfAnalysis.takeProfit.toFixed(pair.digits) : '—'}</dd>
                    <dt>Risk / reward</dt>
                    <dd>{tfAnalysis.riskReward !== null ? `${tfAnalysis.riskReward.toFixed(2)} R` : '—'}</dd>
                    <dt>Trend / momentum</dt>
                    <dd>{tfAnalysis.trend} · {tfAnalysis.momentum}</dd>
                  </dl>
                </div>
                <div>
                  <ul className="reason-list">
                    {tfAnalysis.reasons.map((r: string, i: number) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* Right column: watchlist + scan summary */}
        <div className="stack">
          <Card
            title="Currency Pair Watchlist"
            subtitle="Major, minor and exotic pairs"
            right={
              <div className="chip-row">
                {(['major', 'minor', 'exotic'] as const).map((g) => (
                  <button key={g} type="button" className={`chip ${groupTab === g ? 'active' : ''}`} onClick={() => setGroupTab(g)}>
                    {GROUP_LABELS[g as keyof typeof GROUP_LABELS] ?? g}
                  </button>
                ))}
              </div>
            }
          >
            <div className="grid grid-auto">
              {groupPairs.map((p) => {
                const quote = quotes[p.symbol];
                const dir = quote ? (quote.change > 0 ? 'up' : quote.change < 0 ? 'down' : 'flat') : 'flat';
                return (
                  <button
                    key={p.symbol}
                    type="button"
                    className={`pair-card ${p.symbol === symbol ? 'selected' : ''}`}
                    onClick={() => {
                      setSymbol(p.symbol);
                    }}
                  >
                    <div className="pair-card-top">
                      <div>
                        <div className="pair-symbol">{p.symbol}</div>
                        <div className="pair-name">{p.name}</div>
                      </div>
                    </div>
                    <div className="pair-meta">
                      <span className="pair-price">{quote ? quote.last.toFixed(p.digits) : '—'}</span>
                      {quote ? (
                        <span className={dir}>
                          {quote.changePct >= 0 ? '+' : ''}
                          {quote.changePct.toFixed(2)}%
                        </span>
                      ) : (
                        <span className="mute">…</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="row small mute" style={{ marginTop: 10 }}>
              <span>Quotes refresh from the demo generator · never presented as live prices.</span>
            </div>
          </Card>

          <Card
            title="Selected Pair Quick Scan"
            subtitle={`${pair.symbol} · ${timeframe} · 30 strategies`}
            right={<button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/analyse-all')}>Details →</button>}
          >
            <div className="row" style={{ marginBottom: 12 }}>
              <SymbolSelect value={symbol} onChange={setSymbol} />
              <div className="field">
                <span className="field-label">Timeframe</span>
                <TimeframeSelector value={timeframe} onChange={setTimeframe} allowAll />
              </div>
            </div>
            {batch.length === 0 ? (
              <Spinner label="Waiting for candles…" />
            ) : (
              <>
                <div className="stat-grid">
                  <Stat label="BUY" value={actionCounts.BUY ?? 0} tone="good" />
                  <Stat label="SELL" value={actionCounts.SELL ?? 0} tone="bad" />
                  <Stat label="WAIT" value={actionCounts.WAIT ?? 0} tone="gold" />
                  <Stat label="Consolidation" value={actionCounts.CONSOLIDATION ?? 0} tone="blue" />
                  <Stat label="No setup" value={actionCounts['NO SETUP'] ?? 0} />
                </div>
                {primary && (
                  <div style={{ marginTop: 12 }}>
                    <div className="row-between">
                      <div>
                        <div className="strong small">Highest-conviction setup</div>
                        <div className="mute small">
                          #{primary.strategy.number} {primary.strategy.name}
                        </div>
                      </div>
                      <ActionBadge action={primary.setup.action} />
                    </div>
                    <div className="conf-bar" style={{ marginTop: 8 }}>
                      <i style={{ width: `${Math.min(100, Math.max(0, primary.setup.confidence))}%` }} />
                    </div>
                    <div className="row small mute" style={{ marginTop: 6 }}>
                      <span>Confidence {primary.setup.confidence}%</span>
                      <span>·</span>
                      <span>{primary.setup.condition}</span>
                    </div>
                  </div>
                )}
              </>
            )}
          </Card>

          <Card title="Live Market Data Integration" subtitle="Provider connection status">
            <div className="stack" style={{ gap: 8 }}>
              {(status?.providers ?? []).map((p) => (
                <div className="row-between" key={p.id}>
                  <div>
                    <div className="strong small">{p.name}</div>
                    <div className="mute small">{p.purpose}</div>
                  </div>
                  <span className={`pill ${p.connected ? 'pill-green' : 'pill-mute'}`}>{p.connected ? 'Connected' : p.apiKeyConfigured ? 'Key set · not live' : 'Not connected'}</span>
                </div>
              ))}
              {!status && !statusError && <Spinner label="Checking providers…" />}
              {statusError && <ErrorBox message={statusError} />}
            </div>
            <p className="mute small" style={{ marginTop: 10 }}>
              Live candles endpoint: <code className="mono">/api/live/candles</code>. Every response carries a <code className="mono">source</code> and{' '}
              <code className="mono">isLive</code> flag that the UI displays as DEMO or LIVE.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
