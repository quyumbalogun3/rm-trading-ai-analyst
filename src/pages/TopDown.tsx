// Multi-timeframe top-down analysis: eight independent timeframe sections
// (M1 → W1). Each timeframe calculates its own BUY / SELL / WAIT result, entry,
// stop loss, take profit and market condition; the weighted combination gives
// the overall top-down verdict.

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ActionBadge, Card, DemoFlag, ErrorBox, Spinner, Stat, fmt } from '../components/ui';
import { ExchangeSelect, SymbolSelect } from '../components/controls';
import { useApp } from '../state/AppContext';
import { loadCandles } from '../api/marketCache';
import { buildTopDown, analyzeTimeframe, type TimeframeAnalysis } from '../engine/topdown';
import OverallPairSignal from '../components/OverallPairSignal';
import { TIMEFRAMES } from '../../shared/timeframes.js';
import type { TimeframeId, Candle } from '../engine/types';

const ORDER: TimeframeId[] = ['W1', 'D1', 'H4', 'H1', 'M30', 'M15', 'M5', 'M1'] as TimeframeId[];
const TF_NAME: Record<string, string> = Object.fromEntries(TIMEFRAMES.map((t: { id: string; name: string }) => [t.id, t.name]));

export default function TopDown() {
  const { symbol, setInstrument, exchange, pair, timeframe, setTimeframe, status } = useApp();
  const [byTf, setByTf] = useState<Partial<Record<TimeframeId, Candle[]>>>({});
  const [prov, setProv] = useState<Partial<Record<TimeframeId, { source?: string; isLive?: boolean; latestCandleAt?: string | null; provider?: string | null }>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<TimeframeId | null>(timeframe);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    Promise.all(ORDER.map((tf) => loadCandles(symbol, tf, 320).then((p) => [tf, p] as const)))
      .then((entries) => {
        if (!alive) return;
        const map: Partial<Record<TimeframeId, Candle[]>> = {};
        const pmap: Partial<Record<TimeframeId, { source?: string; isLive?: boolean; latestCandleAt?: string | null; provider?: string | null }>> = {};
        for (const [tf, payload] of entries) { map[tf] = payload.candles; pmap[tf] = payload; }
        setByTf(map);
        setProv(pmap);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'Unable to load multi-timeframe candles');
        setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [symbol, reloadKey]);

  const summary = useMemo(() => {
    const rows: TimeframeAnalysis[] = [];
    for (const tf of ORDER) {
      const c = byTf[tf];
      if (c && c.length) rows.push(analyzeTimeframe(tf, c));
    }
    return rows.length ? buildTopDown(rows) : null;
  }, [byTf]);

  const digits = pair.digits;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Top-Down <span>Analysis</span>
          </h1>
          <p className="page-sub">
            Multi-timeframe analysis from weekly down to one minute. Each timeframe computes its own signal, entry, stop loss, take profit and market condition independently.
          </p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
          <SymbolSelect value={symbol} exchange={exchange} onChange={(s, ex) => setInstrument(s, ex)} />
            <ExchangeSelect symbol={symbol} />
        </div>
      </div>

      <Card
        title={`${pair.symbol} · ${pair.name}`}
        subtitle="Weighted verdict combines all eight timeframes (W1 ×5, D1 ×4, H4 ×3, H1 ×2.5, M30 ×2, M15 ×1.5, M5 ×1, M1 ×0.5)"
        right={
          <div className="row">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReloadKey((k) => k + 1)}>
              Re-run analysis
            </button>
            <Link to="/analyse-all" className="btn btn-gold btn-sm">
              Run all 30 strategies →
            </Link>
          </div>
        }
      >
        {loading ? (
          <Spinner label="Loading 8 timeframes…" />
        ) : error ? (
          <ErrorBox message={error} onRetry={() => setReloadKey((k) => k + 1)} />
        ) : !summary ? (
          <ErrorBox message="No timeframe data available." />
        ) : (
          <div className="stack">
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <ActionBadge action={summary.verdict} size="lg" />
              <span className="pill pill-gold">{summary.confluence}</span>
              <span className="pill">Alignment {summary.alignmentScore >= 0 ? '+' : ''}{summary.alignmentScore.toFixed(1)}</span>
              <span className="pill pill-green">{summary.bullish} bullish</span>
              <span className="pill pill-red">{summary.bearish} bearish</span>
              <span className="pill pill-mute">{summary.neutral} neutral</span>
            </div>
            <div className="meter">
              <div className="meter-center" />
              <i
                style={{
                  width: `${Math.min(50, Math.abs(summary.alignmentScore) / 2)}%`,
                  left: summary.alignmentScore >= 0 ? `calc(50% + ${Math.min(50, Math.abs(summary.alignmentScore) / 2)}%)` : undefined,
                  right: summary.alignmentScore < 0 ? `calc(50% + ${Math.min(50, Math.abs(summary.alignmentScore) / 2)}%)` : undefined,
                }}
              />
            </div>
            <ul className="reason-list">
              {summary.reasons.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {loading ? null : summary ? (
        <div className="stack">
          {summary.rows.map((row) => {
            const open = expanded === row.timeframe;
            const leading = row.direction === 'short';
            return (
              <section key={row.timeframe} className={`tf-row ${row.timeframe === timeframe ? 'current' : ''}`}>
                <button
                  type="button"
                  className="tf-row-head"
                  aria-expanded={open}
                  onClick={() => {
                    setExpanded(open ? null : row.timeframe);
                    setTimeframe(row.timeframe);
                  }}
                >
                  <span className="tf-tag">{row.timeframe}</span>
                  <span className="tf-detail">
                    <span className="small mute">{TF_NAME[row.timeframe]}</span>
                    <span className="tf-row-meta small">
                      {row.trend} · {row.condition} · vol {row.volatilityPct.toFixed(2)}% · weight ×{row.weight}
                    </span>
                  </span>
                  <span className="row small" style={{ gap: 8 }}>
                    {row.entry !== null && (
                      <span className="mono small mute">
                        E {fmt(row.entry, digits)} · SL {fmt(row.stopLoss, digits)} · TP {fmt(row.takeProfit, digits)}
                      </span>
                    )}
                    <span className={`pill ${leading ? 'pill-red' : row.direction === 'long' ? 'pill-green' : 'pill-mute'}`}>{row.confidence}%</span>
                    <ActionBadge action={row.signal} size="sm" />
                    <span aria-hidden className="mute">
                      {open ? '▾' : '▸'}
                    </span>
                  </span>
                </button>

                {open && (
                  <div className="tf-row-body">
                    <div className="stat-grid">
                      <Stat label="Signal" value={<ActionBadge action={row.signal} size="sm" />} />
                      <Stat label="Entry" value={fmt(row.entry, digits)} tone="gold" />
                      <Stat label="Stop loss" value={fmt(row.stopLoss, digits)} tone="bad" />
                      <Stat label="Take profit" value={fmt(row.takeProfit, digits)} tone="good" />
                      <Stat label="Risk / reward" value={row.riskReward !== null ? `${row.riskReward.toFixed(2)} R` : '—'} />
                      <Stat label="Confidence" value={`${row.confidence}%`} tone="blue" />
                      <Stat label="ADX (14)" value={row.adx !== null ? row.adx.toFixed(1) : '—'} />
                      <Stat label="RSI (14)" value={row.rsi !== null ? row.rsi.toFixed(1) : '—'} />
                    </div>
                    <div className="two-col-even" style={{ marginTop: 12 }}>
                      <div>
                        <div className="strong small" style={{ marginBottom: 6 }}>
                          Market condition
                        </div>
                        <dl className="kv">
                          <dt>Condition</dt>
                          <dd>{row.condition}</dd>
                          <dt>Trend</dt>
                          <dd>{row.trend}</dd>
                          <dt>Momentum</dt>
                          <dd>{row.momentum}</dd>
                          <dt>Volatility (ATR %)</dt>
                          <dd>{row.volatilityPct.toFixed(2)}%</dd>
                        </dl>
                      </div>
                      <div>
                        <div className="strong small" style={{ marginBottom: 6 }}>
                          Timeframe reasoning
                        </div>
                        <ul className="reason-list">
                          {row.reasons.map((r: string, i: number) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                    <div className="row" style={{ marginTop: 10 }}>
                      <Link className="btn btn-ghost btn-sm" to={`/chart`} onClick={() => setTimeframe(row.timeframe)}>
                        View {row.timeframe} chart →
                      </Link>
                      <span className={`pill ${prov[row.timeframe]?.source === 'LIVE' && prov[row.timeframe]?.isLive ? 'pill-green' : 'pill-mute'}`} data-testid={`tf-source-${row.timeframe}`}>{prov[row.timeframe]?.source === 'LIVE' && prov[row.timeframe]?.isLive ? 'LIVE' : 'DEMO'} · {prov[row.timeframe]?.provider ?? 'fallback'} · latest {prov[row.timeframe]?.latestCandleAt ?? 'unavailable'} · {byTf[row.timeframe]?.length ?? 0} candles</span>
                    </div>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : null}

      <OverallPairSignal compact />

      <div className="notice">
        <span aria-hidden>ℹ</span>
        <span>
          This top-down view is computed live in your browser from the candle series returned by the market API. In demo mode those candles are simulated; no live price or
          real-money order is involved.
        </span>
      </div>
    </div>
  );
}
