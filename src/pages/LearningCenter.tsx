// RM AI LEARNING CENTER — analyse, record, monitor, investigate and learn.
// LIVE and DEMO statistics are always displayed separately.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  fetchLearningInvestigations,
  fetchLearningOverview,
  fetchLearningSignals,
  markLearningAlertsRead,
  monitorAllLearningSignals,
  type LearningOverview,
  type LearningSignalSummary,
} from '../api/client';
import { ActionBadge, Card, Empty, ErrorBox, Spinner, Stat } from '../components/ui';

type Rec = Record<string, any>;
const SOURCES = ['DEMO', 'LIVE'] as const;
const SECTIONS = [
  ['overview', 'Learning Overview'],
  ['signals', 'Signal History'],
  ['monitoring', 'Outcome Monitoring'],
  ['investigations', 'Mistake Investigations'],
  ['memory', 'Learning Memory'],
  ['strategies', 'Strategy Performance'],
  ['markets', 'Market Performance'],
  ['improvements', 'Improvement Reports'],
] as const;

function n(v: unknown, digits = 2): string {
  const x = Number(v);
  return Number.isFinite(x) ? x.toFixed(digits) : '—';
}
function pct(v: unknown): string {
  const x = Number(v);
  return v !== null && v !== undefined && Number.isFinite(x) ? `${x}%` : '—';
}
function dt(v: unknown): string {
  if (!v) return '—';
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}
function labelOutcome(o: Rec | null | undefined): string {
  if (!o) return 'Pending';
  return String(o.decision || o.outcome || o.status || 'Pending').replaceAll('_', ' ');
}

export default function LearningCenter() {
  const [source, setSource] = useState<'DEMO' | 'LIVE'>('DEMO');
  const [overview, setOverview] = useState<LearningOverview | null>(null);
  const [signals, setSignals] = useState<LearningSignalSummary[]>([]);
  const [investigations, setInvestigations] = useState<Rec[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [symbolFilter, setSymbolFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, sg, inv] = await Promise.all([
        fetchLearningOverview(),
        fetchLearningSignals(source),
        fetchLearningInvestigations(source),
      ]);
      setOverview(ov);
      setSignals(sg.signals || []);
      setInvestigations(inv.investigations || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the Learning Center.');
    } finally {
      setLoading(false);
    }
  }, [source]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = overview?.summary;
  const stats: Rec = summary?.stats?.[source] || {};
  const rankings: Rec[] = summary?.rankings?.[source] || [];
  const markets: Rec[] = summary?.marketPerformance?.[source] || [];
  const timeframes: Rec[] = summary?.timeframePerformance?.[source] || [];
  const conditions: Rec[] = summary?.conditionPerformance?.[source] || [];
  const failureReasons: Rec[] = summary?.failureReasons?.[source] || [];
  const patterns: Rec[] = summary?.successfulPatterns?.[source] || [];
  const memory: Rec = summary?.memory?.[source] || {};
  const reports: Rec = summary?.improvementReports?.[source] || {};
  const alerts: Rec[] = summary?.alerts || [];
  const unread = alerts.filter((a) => !a.read).length;

  const filteredSignals = useMemo(() => signals.filter((s) => {
    if (symbolFilter !== 'ALL' && s.symbol !== symbolFilter) return false;
    if (statusFilter !== 'ALL' && (s.outcome?.status || 'pending') !== statusFilter) return false;
    return true;
  }), [signals, symbolFilter, statusFilter]);

  const pending = filteredSignals.filter((s) => (s.action === 'BUY' || s.action === 'SELL') && (!s.outcome || !s.outcome.terminal));
  const waitCount = signals.filter((s) => s.action === 'WAIT').length;

  const runMonitor = async () => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = (await monitorAllLearningSignals(10)) as Rec;
      setNotice(`Monitoring pass complete: ${res.processed || 0} of ${res.attempted || 0} open signal(s) updated${res.errors?.length ? `, ${res.errors.length} could not update` : ''}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Monitoring failed.');
    } finally {
      setBusy(false);
    }
  };

  const readAlerts = async () => {
    try {
      await markLearningAlertsRead();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark alerts read.');
    }
  };

  if (loading && !overview) return <div className="stack"><Spinner label="Loading RM AI Learning Center…" /></div>;
  if (error && !overview) return <div className="stack"><ErrorBox message={error} onRetry={() => void load()} /></div>;

  return (
    <div className="stack learn-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">RM AI <span>Learning Center</span></h1>
          <p className="page-sub">Every valid Overall Pair Signal is recorded automatically, monitored against later candles, investigated when it fails, and used as evidence — never to rewrite history or strategy rules.</p>
        </div>
        <div className="page-actions learn-actions">
          <div className="learn-source-tabs" role="group" aria-label="Separate LIVE and DEMO statistics">
            {SOURCES.map((s) => (
              <button key={s} type="button" className={`btn btn-sm ${source === s ? (s === 'LIVE' ? 'btn-gold' : 'btn-blue') : 'btn-ghost'}`} onClick={() => setSource(s)} aria-pressed={source === s}>
                {s} statistics
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()} disabled={loading}>↻ Refresh</button>
          <button type="button" className="btn btn-gold btn-sm" onClick={() => void runMonitor()} disabled={busy}>{busy ? 'Monitoring…' : 'Monitor open setups'}</button>
        </div>
      </div>

      <div className={`notice ${source === 'LIVE' ? 'notice-info' : 'notice-warn'}`}>
        <span aria-hidden>{source === 'LIVE' ? '●' : '◆'}</span>
        <span>
          <strong>Viewing {source} statistics only.</strong>{' '}
          {source === 'LIVE'
            ? 'Only validated Twelve Data candles are recorded as LIVE. If live data is unavailable, monitoring keeps the outcome pending instead of substituting DEMO candles.'
            : 'DEMO signals come from the deterministic simulated feed. They are analytical test records, not genuine live trading recommendations.'}
          {' '}LIVE and DEMO performance are never combined.
        </span>
      </div>

      {overview?.storage?.warning && <div className="notice notice-warn"><span>⚠</span><span>{overview.storage.warning}</span></div>}
      {overview?.storage && !overview.storage.persistent && (
        <div className="notice notice-warn"><span>⚠</span><span><strong>Temporary storage:</strong> {overview.storage.note}</span></div>
      )}
      {error && <ErrorBox message={error} onRetry={() => void load()} />}
      {notice && <div className="notice notice-info" role="status"><span>✓</span><span>{notice}</span></div>}

      <nav className="learn-jump" aria-label="Learning Center sections">
        {SECTIONS.map(([id, label]) => <a key={id} href={`#learn-${id}`}>{label}</a>)}
      </nav>

      <section id="learn-overview" className="learn-section">
        <Card title="1 · Learning Overview" subtitle={`${source} performance · generated ${dt(summary?.generatedAt)}`} right={<span className={`data-flag ${source === 'LIVE' ? 'live' : 'demo'}`}>{source} ONLY</span>}>
          <div className="learn-stats">
            <Stat label="Recorded signals" value={stats.totalSignals ?? 0} tone="blue" sub={`${stats.buySignals ?? 0} BUY · ${stats.sellSignals ?? 0} SELL · ${stats.waitSignals ?? 0} WAIT`} />
            <Stat label="Completed setups" value={stats.completedObservations ?? 0} sub={`${stats.waitingOrOpen ?? 0} waiting / open · ${waitCount} WAIT (not trades)`} />
            <Stat label="Resolved wins / losses" value={`${stats.wins ?? 0} / ${stats.losses ?? 0}`} tone={(stats.wins ?? 0) > (stats.losses ?? 0) ? 'good' : 'neutral'} sub={`${stats.ambiguous ?? 0} ambiguous · ${stats.invalidated ?? 0} invalidated · ${stats.expired ?? 0} expired`} />
            <Stat label="Win rate" value={stats.winRate === null || stats.winRate === undefined ? '—' : pct(stats.winRate)} tone="gold" sub="Resolved outcomes only; WAIT excluded" />
            <Stat label="Avg planned R:R" value={n(stats.avgRiskReward)} sub="Entry / stop / TP1 levels" />
            <Stat label="Profit / loss (R)" value={stats.totalR === null || stats.totalR === undefined ? '—' : `${n(stats.totalR, 3)}R`} tone={Number(stats.totalR) > 0 ? 'good' : Number(stats.totalR) < 0 ? 'bad' : 'neutral'} sub={`Average ${n(stats.avgR, 3)}R`} />
            <Stat label="Max drawdown" value={stats.maxDrawdownR === null || stats.maxDrawdownR === undefined ? '—' : `${n(stats.maxDrawdownR, 3)}R`} tone="bad" sub="Chronological resolved outcomes" />
            <Stat label="Open investigations" value={investigations.length} sub={`${investigations.filter((i) => i.status === 'UNRESOLVED').length} unresolved`} />
          </div>
          <p className="mute small learn-note">WAIT signals are never treated as trades. Win/loss figures use only observed candle outcomes; ambiguous candles stay ambiguous. No profitability is guaranteed.</p>
        </Card>
      </section>

      <section id="learn-signals" className="learn-section">
        <Card
          title="2 · Signal History"
          subtitle={`${filteredSignals.length} of ${signals.length} ${source} records · immutable originals`}
          right={<span className="mute small">Stored on server</span>}
          pad={false}
        >
          <div className="learn-filters">
            <label className="field"><span className="field-label">Market</span>
              <select value={symbolFilter} onChange={(e) => setSymbolFilter(e.target.value)} aria-label="Filter signals by market">
                <option value="ALL">All 3 markets</option><option value="EUR/USD">EUR/USD</option><option value="GBP/USD">GBP/USD</option><option value="XAU/USD">XAU/USD</option>
              </select>
            </label>
            <label className="field"><span className="field-label">Outcome</span>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter signals by outcome">
                <option value="ALL">All outcomes</option>
                {['pending', 'waiting_entry', 'open', 'win', 'loss', 'ambiguous', 'invalidated', 'expired', 'not_applicable'].map((s) => <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>)}
              </select>
            </label>
          </div>
          {filteredSignals.length === 0 ? (
            <div className="card-body"><Empty title={`No ${source} signals recorded yet`}>Select a market on the Dashboard. A valid Overall Pair Signal is saved automatically with its original candles and 30 strategy results.</Empty></div>
          ) : (
            <div className="table-wrap">
              <table className="data learn-table">
                <thead><tr><th>Recorded</th><th>Market</th><th>TF</th><th>Verdict</th><th>Conf.</th><th>Entry / SL / TP1</th><th>Outcome</th><th>Investigation</th><th /></tr></thead>
                <tbody>
                  {filteredSignals.map((s) => (
                    <tr key={s.id}>
                      <td>{dt(s.recordedAt || s.analysisAt)}</td>
                      <td className="mono">{s.symbol}</td><td>{s.timeframe}</td>
                      <td><ActionBadge action={s.action} size="sm" /></td>
                      <td>{n(s.confidence, 0)}%</td>
                      <td className="mono">{s.trade ? `${n(s.trade.entry, 5)} / ${n(s.trade.stopLoss, 5)} / ${n(s.trade.tp1, 5)}` : '—'}</td>
                      <td><span className={`pill outcome-pill outcome-${String(s.outcome?.status || 'pending')}`}>{labelOutcome(s.outcome)}</span></td>
                      <td>{s.hasInvestigation || s.investigationStatus ? <span className={`pill ${s.investigationStatus === 'RESOLVED' ? 'pill-gold' : 'pill-mute'}`}>{s.investigationStatus || 'Recorded'}</span> : '—'}</td>
                      <td><Link className="btn btn-ghost btn-sm" to={`/learning/signals/${encodeURIComponent(s.id)}`}>Details →</Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </section>

      <section id="learn-monitoring" className="learn-section">
        <Card title="3 · Outcome Monitoring" subtitle="Actual candle touches after a BUY or SELL signal" right={<button type="button" className="btn btn-gold btn-sm" onClick={() => void runMonitor()} disabled={busy}>{busy ? 'Checking…' : 'Update now'}</button>}>
          {pending.length === 0 ? <Empty title="No open directional setups">Pending BUY/SELL signals will appear here. WAIT signals are not monitored as trades.</Empty> : (
            <div className="learn-cards">
              {pending.slice(0, 12).map((s) => (
                <Link to={`/learning/signals/${encodeURIComponent(s.id)}`} key={s.id} className="learn-mini-card">
                  <div className="learn-mini-head"><ActionBadge action={s.action} size="sm" /><strong>{s.symbol} · {s.timeframe}</strong><span>{n(s.confidence, 0)}%</span></div>
                  <p className="mono">Entry {n(s.trade?.entry, 5)} · SL {n(s.trade?.stopLoss, 5)}</p>
                  <p className="mute small">TP1 {n(s.trade?.tp1, 5)} · TP2 {n(s.trade?.tp2, 5)} · TP3 {n(s.trade?.tp3, 5)}</p>
                  <span className="pill pill-mute">{labelOutcome(s.outcome)}</span>
                </Link>
              ))}
            </div>
          )}
          <p className="mute small learn-note">If one candle touches both stop-loss and an unconfirmed target, the outcome is marked AMBIGUOUS rather than guessed. LIVE monitoring never falls back to DEMO candles.</p>
        </Card>
      </section>

      <section id="learn-investigations" className="learn-section">
        <Card title="4 · Mistake Investigations" subtitle={`${investigations.length} ${source} investigation(s) · evidence-based, can remain UNRESOLVED`}>
          {investigations.length === 0 ? <Empty title="No investigations yet">When a monitored setup fails, misses entry or becomes ambiguous, RM records what it expected, what happened and the evidence-based reason — without inventing a cause.</Empty> : (
            <div className="learn-cards">
              {investigations.slice(0, 20).map((inv) => (
                <article className="learn-mini-card" key={String(inv.id)}>
                  <div className="learn-mini-head">
                    <strong>{String(inv.symbol)} · {String(inv.timeframe)} · {String(inv.action)}</strong>
                    <span className={`pill ${inv.status === 'RESOLVED' ? 'pill-gold' : 'pill-mute'}`}>{String(inv.status || 'UNRESOLVED')}</span>
                  </div>
                  <p className="mute small">{dt(inv.createdAt)} · {String(inv.outcomeAtInvestigation || '').replaceAll('_', ' ')}</p>
                  <p><strong>Possible reason:</strong> {String(inv.possibleReason || 'UNRESOLVED — insufficient evidence')}</p>
                  <p><strong>Confidence in explanation:</strong> {pct(inv.confidenceInExplanation)}</p>
                  <p className="mute small"><strong>Lesson:</strong> {String(inv.lesson || '')}</p>
                  <Link className="btn btn-ghost btn-sm" to={`/learning/signals/${encodeURIComponent(String(inv.signalId || String(inv.id).replace(/^investigation:/, '')))}`}>Full evidence →</Link>
                </article>
              ))}
            </div>
          )}
        </Card>
      </section>

      <section id="learn-memory" className="learn-section">
        <Card title="5 · Learning Memory" subtitle="Verified patterns only · strategy rules are never auto-modified" right={<span className="pill pill-gold">Evidence only</span>}>
          <div className="learn-memory-grid">
            <div><h4>Repeated strategy failures</h4>{(memory.repeatedStrategyFailures || []).length ? (memory.repeatedStrategyFailures as Rec[]).map((x, i) => <p key={i} className="pill-note">{String(x.lesson || x.strategy || JSON.stringify(x))}</p>) : <p className="mute small">No strategy has at least 3 verified losses in this source yet.</p>}</div>
            <div><h4>Successful conditions</h4>{(memory.successfulUnderConditions || []).length ? (memory.successfulUnderConditions as Rec[]).map((x, i) => <p key={i} className="pill-note">{String(x.lesson || x.condition || JSON.stringify(x))}</p>) : <p className="mute small">Not enough resolved observations to identify condition-specific strength yet.</p>}</div>
            <div><h4>False breakout / liquidity sweeps</h4>{(memory.commonFalseBreakoutPatterns || []).length ? (memory.commonFalseBreakoutPatterns as Rec[]).map((x, i) => <p key={i} className="pill-note">{x.occurrences} occurrence(s): {String(x.lesson)}</p>) : <p className="mute small">No repeated verified failure pattern yet.</p>}</div>
            <div><h4>Timeframe disagreements</h4>{(memory.timeframeDisagreements || []).length ? (memory.timeframeDisagreements as Rec[]).map((x, i) => <p key={i} className="pill-note">{x.occurrences} occurrence(s): {String(x.lesson)}</p>) : <p className="mute small">No repeated timeframe disagreement pattern yet.</p>}</div>
            <div><h4>Poor risk-to-reward setups</h4>{(memory.poorRiskRewardSetups || []).length ? (memory.poorRiskRewardSetups as Rec[]).map((x, i) => <p key={i} className="pill-note">{x.observations}: {String(x.lesson)}</p>) : <p className="mute small">No verified poor-R:R sample yet.</p>}</div>
            <div><h4>Recurring entry mistakes</h4>{(memory.recurringEntryMistakes || []).length ? (memory.recurringEntryMistakes as Rec[]).map((x, i) => <p key={i} className="pill-note">{x.observations}: {String(x.lesson)}</p>) : <p className="mute small">No repeated entry mistake yet.</p>}</div>
            <div><h4>Market-specific performance</h4>{(memory.marketSpecificPerformance || []).length ? (memory.marketSpecificPerformance as Rec[]).map((x, i) => <p key={i} className="mono pill-note">{String(x.market)}: {x.observations} resolved · {String(x.winRate ?? '—')}% win · {n(x.avgR, 3)}R</p>) : <p className="mute small">Insufficient resolved data.</p>}</div>
            <div><h4>Data-gap reminders</h4>{(memory.dataGapReminders || []).length ? (memory.dataGapReminders as Rec[]).map((x, i) => <p key={i} className="pill-note">{x.occurrences} occurrence(s): {String(x.lesson)}</p>) : <p className="mute small">No data-gap issue recorded.</p>}</div>
          </div>
          <p className="mute small learn-note">{String(memory.note || 'Learning Memory records evidence only. It does not alter the 30 strategy rules or manipulate historical results.')}</p>
        </Card>
      </section>

      <section id="learn-strategies" className="learn-section">
        <Card title="6 · Strategy Performance" subtitle={`${source} ranking · minimum ${5} resolved observations before ranking`} pad={false}>
          <div className="table-wrap">
            <table className="data learn-table">
              <thead><tr><th>Strategy</th><th>Status</th><th>Obs.</th><th>Wins</th><th>Losses</th><th>Win rate</th><th>Avg R</th><th>Drawdown</th><th>Best / worst condition</th></tr></thead>
              <tbody>
                {rankings.length === 0 ? <tr><td colSpan={9}><div className="empty"><strong>No strategy observations yet</strong><p>Record and monitor signals to build verified strategy performance.</p></div></td></tr> : rankings.map((r) => (
                  <tr key={String(r.id)}>
                    <td><strong>#{String(r.number)} {String(r.name)}</strong><div className="mute small">{String(r.category || '')}</div></td>
                    <td><span className={`pill ${r.sampleAdequate ? 'pill-gold' : 'pill-mute'}`}>{String(r.label || (r.sampleAdequate ? `Rank #${r.rank}` : 'Insufficient sample'))}</span></td>
                    <td>{String(r.observations ?? 0)}</td><td>{String(r.wins ?? 0)}</td><td>{String(r.losses ?? 0)}</td>
                    <td>{pct(r.winRate)}</td><td>{n(r.avgR, 3)}</td><td>{n(r.maxDrawdownR, 3)}</td>
                    <td className="mute small">
                      {(r.bestConditions as Rec[] | undefined)?.map((c) => `${c.condition} ${c.winRate}%`).join(' · ') || '—'}
                      {(r.worstConditions as Rec[] | undefined)?.length ? <div>Worst: {(r.worstConditions as Rec[]).map((c) => `${c.condition} ${c.winRate}%`).join(' · ')}</div> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </section>

      <section id="learn-markets" className="learn-section">
        <Card title="7 · Market Performance" subtitle={`${source} · separated by market, timeframe and market condition`}>
          <div className="learn-three-col">
            <div><h4>By market</h4>
              {markets.length === 0 ? <p className="mute small">No data.</p> : markets.map((m) => <p key={String(m.key)} className="learn-perf-row"><strong>{String(m.key)}</strong><span>{m.totalSignals} signals · {m.resolvedObservations} resolved · {pct(m.winRate)} win · {n(m.avgR, 3)}R</span></p>)}
            </div>
            <div><h4>By timeframe</h4>
              {timeframes.length === 0 ? <p className="mute small">No data.</p> : timeframes.map((t) => <p key={String(t.key)} className="learn-perf-row"><strong>{String(t.key)}</strong><span>{t.totalSignals} signals · {pct(t.winRate)} win · {n(t.avgR, 3)}R</span></p>)}
            </div>
            <div><h4>By market condition</h4>
              {conditions.length === 0 ? <p className="mute small">No data.</p> : conditions.map((c) => <p key={String(c.key)} className="learn-perf-row"><strong>{String(c.key)}</strong><span>{c.totalSignals} signals · {pct(c.winRate)} win · {n(c.avgR, 3)}R</span></p>)}
            </div>
          </div>
          <h4 className="learn-subhead">Most common failure reasons</h4>
          {failureReasons.length === 0 ? <p className="mute small">No evidence-based failure investigations yet.</p> : failureReasons.map((f) => <p key={String(f.cause)} className="pill-note"><strong>{String(f.label || f.cause)}</strong> — {String(f.count)} case(s) ({pct(f.sharePct)}). {String(f.lesson || '')}</p>)}
          <h4 className="learn-subhead">Most successful historical setup patterns</h4>
          {patterns.length === 0 ? <p className="mute small">No resolved setup patterns yet.</p> : patterns.slice(0, 10).map((p, i) => <p key={i} className="pill-note"><strong>{String(p.pattern)}</strong> — {String(p.observations)} obs · {pct(p.winRate)} win · {n(p.avgR, 3)}R {p.sampleAdequate ? '' : '(small sample — not ranked)'}</p>)}
        </Card>
      </section>

      <section id="learn-improvements" className="learn-section">
        <Card title="8 · Improvement Reports" subtitle="Proposals only — never auto-applied to the 30 strategies">
          <p className="mute small learn-note">{String(reports.policy || 'No proposal is automatically applied. Strategy rules stay unchanged until tested separately and explicitly approved.')}</p>
          {(reports.proposals || []).length === 0 ? <Empty title="No improvement proposals yet">Proposals appear when verified evidence shows repeated strategy failures or recurring entry mistakes.</Empty> : (
            <div className="learn-cards">
              {(reports.proposals as Rec[]).map((p) => (
                <article className="learn-mini-card" key={String(p.id)}>
                  <div className="learn-mini-head"><strong>{String(p.target || 'Proposal')}</strong><span className="pill pill-mute">{String(p.status || 'PROPOSED')}</span></div>
                  <p>{String(p.issue || '')}</p>
                  <p className="mute small"><strong>Proposal:</strong> {String(p.proposal || '')}</p>
                  <p className="mute small">Separate testing required: {p.requiresSeparateTesting ? 'Yes' : 'No'} · Applied to strategy: {p.appliedToStrategy ? 'Yes' : 'No'}</p>
                </article>
              ))}
            </div>
          )}
        </Card>
      </section>

      <Card title="Learning Alerts" subtitle={`${alerts.length} total · ${unread} unread · deduplicated`} right={alerts.length > 0 ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => void readAlerts()}>Mark all read</button> : undefined}>
        {alerts.length === 0 ? <Empty title="No learning alerts yet">Alerts are created when entry, TP levels or stop-loss are reached, a setup becomes invalid, an investigation completes, or a repeated mistake is detected.</Empty> : (
          <div className="learn-alert-list">
            {alerts.slice(0, 30).map((a) => (
              <div key={String(a.id)} className={`learn-alert ${a.read ? 'read' : 'unread'}`}>
                <span className="learn-alert-dot" aria-hidden />
                <div>
                  <strong>{String(a.message || '')}</strong>
                  <p className="mute small">{String(a.source || '')} · {String(a.type || '')} · {dt(a.createdAt)}</p>
                </div>
                {a.signalId && <Link className="btn btn-ghost btn-sm" to={`/learning/signals/${encodeURIComponent(String(a.signalId))}`}>Open</Link>}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
