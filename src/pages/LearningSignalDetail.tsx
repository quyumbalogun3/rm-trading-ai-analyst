// Recorded signal detail: original immutable analysis, monitored outcome,
// evidence-based investigation, historical comparison and alerts.

import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fetchLearningSignal, monitorLearningSignal, type LearningSignalDetail } from '../api/client';
import { ActionBadge, Card, Empty, ErrorBox, Spinner } from '../components/ui';

type Rec = Record<string, any>;

function n(v: unknown, digits = 5): string {
  const x = Number(v);
  return v !== null && v !== undefined && Number.isFinite(x) ? x.toFixed(digits) : '—';
}
function dt(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}
function pretty(v: unknown): string {
  return String(v ?? '—').replaceAll('_', ' ');
}

export default function LearningSignalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [detail, setDetail] = useState<LearningSignalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      setDetail(await fetchLearningSignal(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this signal.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const monitor = async () => {
    if (!id) return;
    setBusy(true);
    setError(null);
    try {
      await monitorLearningSignal(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Monitoring could not update this signal.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !detail) return <div className="stack"><Spinner label="Loading signal record…" /></div>;
  if (error && !detail) return <div className="stack"><ErrorBox message={error} onRetry={() => void load()} /></div>;
  if (!detail) return <div className="stack"><Empty title="Signal not found" /></div>;

  const sig: Rec = detail.signal;
  const out: Rec | null = detail.outcome as Rec | null;
  const inv: Rec | null = detail.investigation as Rec | null;
  const trade: Rec | null = sig.trade || (sig.levels as Rec | undefined) || null;
  const strategies: Rec[] = sig.strategies || [];
  const rows: Rec[] = sig.timeframeRows || [];
  const history: Rec = detail.historicalComparison as Rec;
  const source = String(sig.source);

  return (
    <div className="stack learn-page">
      <div className="page-head">
        <div>
          <Link to="/learning" className="btn btn-ghost btn-sm">← Learning Center</Link>
          <h1 className="page-title" style={{ marginTop: 8 }}>{String(sig.symbol)} <span>{String(sig.timeframe)}</span></h1>
          <p className="page-sub">Immutable original analysis · recorded {dt(sig.recordedAt)} · {String(sig.id)}</p>
        </div>
        <div className="page-actions">
          <span className={`data-flag ${source === 'LIVE' ? 'live' : 'demo'}`}>{source} RECORD</span>
          <button type="button" className="btn btn-gold btn-sm" onClick={() => void monitor()} disabled={busy}>{busy ? 'Monitoring…' : 'Monitor now'}</button>
        </div>
      </div>

      <div className={`notice ${source === 'LIVE' ? 'notice-info' : 'notice-warn'}`}>
        <span aria-hidden>{source === 'LIVE' ? '●' : '◆'}</span>
        <span><strong>Original analysis preserved.</strong> Later outcomes, investigations and lessons are stored separately and cannot alter this historical snapshot.</span>
      </div>
      {error && <ErrorBox message={error} onRetry={() => void load()} />}

      <div className="learn-detail-grid">
        <Card title="Original Verdict" right={<ActionBadge action={String(sig.action)} size="lg" />}>
          <div className="learn-kv">
            <div><span>Confidence</span><strong>{n(sig.confidence, 0)}%</strong></div>
            <div><span>Market condition</span><strong>{String(sig.marketCondition || '—')}</strong></div>
            <div><span>Trend / structure</span><strong>{String(sig.trend || '—')}</strong></div>
            <div><span>Risk-to-reward</span><strong>{trade?.riskReward ? `${n(trade.riskReward, 2)} : 1` : '—'}</strong></div>
          </div>
          <p className="mute small learn-note">{String(sig.confidenceExplanation || '')}</p>
          {trade && (
            <div className="trade-grid learn-levels">
              {[['Entry', trade.entry], ['Stop Loss', trade.stopLoss], ['TP1', trade.tp1], ['TP2', trade.tp2], ['TP3', trade.tp3]].map(([label, value]) => (
                <div key={String(label)} className="trade-cell"><span>{String(label)}</span><strong className="mono">{n(value)}</strong></div>
              ))}
            </div>
          )}
          <h4 className="learn-subhead">Why RM produced this verdict</h4>
          <ul className="learn-reasons">{(sig.reasonLines || sig.reasons || []).map((r: string, i: number) => <li key={i}>{r}</li>)}</ul>
        </Card>

        <Card title="Final Outcome" subtitle={out ? `Evaluated ${dt(out.evaluatedAt)}` : 'Not monitored yet'}>
          {!out ? <Empty title="Outcome pending">Run monitoring to compare this prediction with subsequent observed candles.</Empty> : (
            <>
              <div className="learn-outcome-head">
                <span className={`pill outcome-${String(out.status)}`}>{String(out.decision || pretty(out.outcome || out.status))}</span>
                <strong>{out.outcomeR !== null && out.outcomeR !== undefined ? `${n(out.outcomeR, 3)}R` : ''}</strong>
              </div>
              <div className="learn-check-grid">
                {[['Entered', out.entered], ['TP1 reached', out.tp1Reached], ['TP2 reached', out.tp2Reached], ['TP3 reached', out.tp3Reached], ['Stop-loss reached', out.stopLossReached], ['Ambiguous', out.ambiguous || out.followThroughAmbiguous]].map(([label, val]) => (
                  <div key={String(label)} className={`learn-check ${val ? 'yes' : ''}`}><span>{val ? '✓' : '○'}</span>{String(label)}</div>
                ))}
              </div>
              <p className="mute small"><strong>Reason:</strong> {String(out.reason || '—')}</p>
              <div className="learn-kv">
                <div><span>MFE</span><strong>{(out.mfeR ?? out.maxFavorableExcursion) !== null && (out.mfeR ?? out.maxFavorableExcursion) !== undefined ? `${n(out.mfeR ?? out.maxFavorableExcursion, 3)}R` : '—'}</strong></div>
                <div><span>MAE</span><strong>{(out.maeR ?? out.maxAdverseExcursion) !== null && (out.maeR ?? out.maxAdverseExcursion) !== undefined ? `${n(out.maeR ?? out.maxAdverseExcursion, 3)}R` : '—'}</strong></div>
                <div><span>Trades observed</span><strong>{String(out.candlesObserved ?? '—')}</strong></div>
                <div><span>Last monitored candle</span><strong>{dt(out.lastMonitoredCandleAtIso)}</strong></div>
              </div>
              <p className="mute small learn-note">Candle touches are used without inventing intra-candle order. A candle touching both stop-loss and an unconfirmed target is marked AMBIGUOUS.</p>
            </>
          )}
        </Card>
      </div>

      <Card title="Mistake Investigation" subtitle={inv ? `${String(inv.status)} · confidence ${n(inv.confidenceInExplanation, 0)}%` : 'No investigation required yet'}>
        {!inv ? <Empty title="No completed investigation">Investigations are created when a setup fails, misses entry, expires or is ambiguous. Insufficient evidence leaves it UNRESOLVED.</Empty> : (
          <div className="learn-investigation">
            <div className="learn-kv">
              <div><span>1 · Original prediction</span><strong>{typeof inv.originalPrediction === 'object' ? String(inv.originalPrediction?.expected || `${sig.action} ${sig.symbol} ${sig.timeframe}`) : String(inv.originalPrediction || `${sig.action} ${sig.symbol} ${sig.timeframe}`)}</strong></div>
              <div><span>2 · Actual movement</span><strong>{typeof inv.actualMarketMovement === 'object' ? String(inv.actualMarketMovement?.summary || pretty(inv.outcomeAtInvestigation)) : String(inv.actualMarketMovement || pretty(inv.outcomeAtInvestigation))}</strong></div>
              <div><span>3 · What analysis expected</span><strong>{String(inv.whatWasExpected || inv.expected || inv.expectedBehaviour || '—')}</strong></div>
              <div><span>4 · What actually happened</span><strong>{String(inv.whatActuallyHappened || inv.actual || inv.actualBehaviour || '—')}</strong></div>
              <div><span>5 · Possible reason</span><strong>{String(inv.possibleReason || 'UNRESOLVED — insufficient evidence')}</strong></div>
              <div><span>6 · Confidence in explanation</span><strong>{n(inv.confidenceInExplanation, 0)}%</strong></div>
            </div>
            <h4 className="learn-subhead">Evidence supporting the explanation</h4>
            <ul className="learn-reasons">{(inv.evidence || []).map((e: string, i: number) => <li key={i}>{e}</li>)}</ul>
            <div className="notice notice-warn"><span>📘</span><span><strong>8 · Lesson recorded:</strong> {String(inv.lesson || 'No lesson recorded.')}</span></div>
            {(inv.unavailableChecks || []).length > 0 && (
              <details className="ops-details"><summary>Checks that could not be confirmed</summary><ul>{(inv.unavailableChecks as string[]).map((c, i) => <li key={i}>{c}</li>)}</ul></details>
            )}
            {(inv.possibleReasons || []).length > 1 && (
              <details className="ops-details"><summary>All assessed explanations</summary>{(inv.possibleReasons as Rec[]).map((r, i) => <p key={i}><strong>{String(r.label)}</strong> ({n(r.confidence, 0)}%) — {String(r.lesson || '')}</p>)}</details>
            )}
          </div>
        )}
      </Card>

      <Card title="Comparison With Previous Verified Setups" subtitle={String(history.basis || '')}>
        <div className="learn-kv">
          <div><span>Similar prior signals found</span><strong>{String(history.similarSignalsFound ?? history.priorObservations ?? 0)}</strong></div>
          <div><span>Verified prior outcomes</span><strong>{String(history.priorObservations ?? 0)}</strong></div>
          <div><span>Prior performance</span><strong>{history.winRate !== null && history.winRate !== undefined ? `${String(history.winRate)}% win · ${n(history.avgR, 3)}R` : 'Insufficient verified history'}</strong></div>
          <div><span>Stronger / weaker confirmation</span><strong>{pretty(history.confirmationStrength || history.confirmationAssessment || '—')}</strong></div>
        </div>
        {history.explanation && <p className="mute small learn-note">{String(history.explanation)}</p>}
        {(history.commonMistakes || []).length > 0 && <p className="mute small"><strong>Repeated mistakes in similar setups:</strong> {(history.commonMistakes as Rec[]).map((m) => `${String(m.label)} ×${String(m.count)}`).join(' · ')}</p>}
        <p className="mute small">Historical performance informs analysis; it does not guarantee future results or force BUY/SELL.</p>
      </Card>

      <Card title="Top-Down Timeframes" subtitle="Recorded multi-timeframe results" pad={false}>
        {rows.length === 0 ? <div className="card-body"><Empty title="No timeframe rows stored" /></div> : (
          <div className="table-wrap"><table className="data"><thead><tr><th>Timeframe</th><th>Signal</th><th>Confidence</th><th>Condition</th><th>Trend</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><td><strong>{String(r.timeframe)}</strong></td><td><ActionBadge action={String(r.signal)} size="sm" /></td><td>{n(r.confidence, 0)}%</td><td>{String(r.condition || '—')}</td><td>{String(r.trend || '—')}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>

      <Card title={`All ${strategies.length} Strategy Results`} subtitle="Original independent strategy outputs at analysis time" pad={false}>
        <div className="table-wrap"><table className="data"><thead><tr><th>#</th><th>Strategy</th><th>Result</th><th>Confidence</th><th>Weight</th><th>Why / excluded</th></tr></thead>
          <tbody>{strategies.map((s) => (
            <tr key={String(s.id || s.number)}>
              <td>#{String(s.number)}</td><td><strong>{String(s.name)}</strong><div className="mute small">{String(s.category || '')}</div></td>
              <td><ActionBadge action={String(s.action || s.result)} size="sm" /></td><td>{n(s.confidence, 0)}%</td><td>{n(s.weight, 2)}</td>
              <td className="mute small">{String(s.excludedReason || (Array.isArray(s.reasons) && s.reasons[0]) || '—')}</td>
            </tr>
          ))}</tbody>
        </table></div>
      </Card>

      {detail.alerts.length > 0 && (
        <Card title="Alerts for this signal">
          {detail.alerts.map((a) => <p key={String(a.id)} className="pill-note"><strong>{dt(a.createdAt)}</strong> — {String(a.message)}</p>)}
        </Card>
      )}

      <div className="learn-audit note">Audit note: this page reads the original immutable snapshot from persistent server storage. Outcomes and lessons are separate derived records. {detail.storage?.note}</div>
    </div>
  );
}
