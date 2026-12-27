// RM OVERALL PAIR SIGNAL panel.
// Runs all registered strategies independently on the selected pair/timeframe
// and displays ONE overall BUY / SELL / WAIT verdict with counts, confidence
// calculation, supporting/conflicting strategies, multi-timeframe confirmation
// and (only when supported) consensus chart levels. Always labels DEMO / LIVE.

import { ActionBadge, Card, DemoFlag, ErrorBox, Spinner, fmt } from './ui';
import { useApp } from '../state/AppContext';
import { useOverallPairSignal, type OverallPairSignalState } from '../hooks/useOverallPairSignal';
import type { OverallStrategyResult } from '../engine/overallSignal';
import { buildTradeDecision } from '../engine/tradeDecision';

type SignalState = Pick<OverallPairSignalState, 'signal' | 'loading' | 'error' | 'reload'>;

function SourceTag({ live, label }: { live: boolean; label?: string }) {
  return <span className={`source-tag ${live ? 'live' : 'demo'}`}>{label ?? (live ? 'LIVE' : 'DEMO')}</span>;
}

function StrategyRows({ items }: { items: OverallStrategyResult[] }) {
  return (
    <ul className="ops-strategy-list">
      {items.map((it) => (
        <li key={it.id} className="ops-strategy-row">
          <span className="ops-strategy-name">
            <b>#{it.number}</b> {it.name}
          </span>
          <span className="ops-strategy-meta">
            <ActionBadge action={it.action} size="sm" />
            <SourceTag live={Boolean(it.isLive && it.source === 'LIVE')} label={it.isLive && it.source === 'LIVE' ? 'LIVE' : it.source === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'DEMO'} />
            <span className="mute small">
              {it.confidence}%{it.riskReward !== null ? ` · ${fmt(it.riskReward, 2)}R` : ''}
            </span>
          </span>
          {it.excludedReason ? <span className="ops-excluded small">{it.excludedReason}</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function OverallPairSignalPanel({ compact = false, state }: { compact?: boolean; state: SignalState }) {
  const { pair } = useApp();
  const { signal, loading, error, reload } = state;
  const digits = pair.digits;
  const decision = signal ? buildTradeDecision(signal) : null;

  return (
    <div className={`ops-panel ${compact ? 'ops-compact' : ''}`} data-testid="overall-signal">
      <Card
        className="ops-card"
        title={
          <span className="ops-title">
            <span className="ops-mark">RM</span> OVERALL TRADE DECISION
          </span>
        }
        subtitle={
          signal
            ? `${signal.symbol}${signal.exchange ? ` · ${signal.exchange.toUpperCase()}` : ''} · ${signal.timeframe} · all ${signal.strategies.length} strategies analysed independently`
            : 'One validated BUY / SELL / WAIT decision from every registered strategy on the selected pair'
        }
        right={
          <div className="row ops-head-actions">
            <DemoFlag isLive={decision?.liveReady} source={decision?.liveReady ? 'live' : 'demo'} />
            <button type="button" className="btn btn-ghost btn-sm" onClick={reload}>
              Re-run analysis
            </button>
          </div>
        }
      >
        {loading ? (
          <Spinner label="Analysing all strategies across 8 timeframes…" />
        ) : error ? (
          <ErrorBox message={error} onRetry={reload} />
        ) : !signal ? (
          <ErrorBox message="Overall signal unavailable for the current data." onRetry={reload} />
        ) : (
          <div className="ops-body">
            {signal.dataStatus === 'DEMO' && signal.demoNotice && (
              <div className="notice ops-demo-notice" data-testid="overall-signal-demo-notice">
                <span aria-hidden>⚠</span>
                <span>
                  <strong>DEMO data — not a live recommendation.</strong> {signal.demoNotice}
                </span>
              </div>
            )}
            {signal.dataStatus === 'UNAVAILABLE' && (
              <div className="error-box" role="alert" data-testid="overall-signal-unavailable">
                <span>{signal.blockReason ?? 'Market data is unavailable.'}</span>
              </div>
            )}

            {decision && (
              <section
                className={`decision-panel decision-${decision.action.toLowerCase()}`}
                data-testid="overall-trade-decision"
                aria-label="RM Overall Trade Decision"
              >
                <div className="decision-head">
                  <div className="decision-kicker">RM OVERALL PAIR SIGNAL · DECISION</div>
                  <div className="decision-top">
                    <ActionBadge action={decision.action} size="lg" />
                    <div className="decision-id">
                      <div className="decision-pair">
                        {decision.symbol}
                        {decision.exchange ? ` · ${decision.exchange.toUpperCase()}` : ''} · {decision.timeframe}
                      </div>
                      <div className="small mute decision-meta">
                        <DemoFlag isLive={decision.liveReady} source={decision.liveReady ? 'live' : 'demo'} />
                        <span>Confidence {decision.confidence}%</span>
                        <span>Condition: {decision.marketCondition}</span>
                        <span>Latest candle: {decision.latestCandleAt ?? 'unavailable'}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {decision.levels ? (
                  <div className="decision-levels" data-testid="trade-decision-levels">
                    <h4 className="ops-section-title">Validated trade levels · {decision.action}</h4>
                    <div className="trade-grid">
                      <div className="trade-cell tone-gold">
                        <span>Entry</span>
                        <b>{fmt(decision.levels.entry, digits)}</b>
                      </div>
                      <div className="trade-cell tone-bad">
                        <span>Stop Loss</span>
                        <b>{fmt(decision.levels.stopLoss, digits)}</b>
                      </div>
                      <div className="trade-cell tone-good">
                        <span>TP1</span>
                        <b>{fmt(decision.levels.tp1, digits)}</b>
                      </div>
                      <div className="trade-cell tone-good">
                        <span>TP2</span>
                        <b>{fmt(decision.levels.tp2, digits)}</b>
                      </div>
                      <div className="trade-cell tone-good">
                        <span>TP3</span>
                        <b>{fmt(decision.levels.tp3, digits)}</b>
                      </div>
                      <div className="trade-cell tone-blue">
                        <span>Risk : Reward</span>
                        <b>{decision.levels.riskReward.toFixed(2)} R</b>
                      </div>
                    </div>
                    <p className="small mute ops-level-note">
                      Directional validation passed:{
                        decision.action === 'BUY'
                          ? ' Stop Loss < Entry < TP1 < TP2 < TP3.'
                          : ' Stop Loss > Entry > TP1 > TP2 > TP3.'
                      }{' '}
                      {decision.supportingStrategies.length > 0
                        ? `Supported by ${decision.supportingStrategies.slice(0, 5).join(', ')}${decision.supportingStrategies.length > 5 ? ` +${decision.supportingStrategies.length - 5} more` : ''}.`
                        : ''}
                    </p>
                  </div>
                ) : (
                  <div className="decision-wait" data-testid="trade-decision-wait">
                    <div className="notice notice-tight">
                      <span aria-hidden>⏳</span>
                      <span>
                        <strong>{decision.action}.</strong>{' '}
                        {decision.blockReason ??
                          'The evidence is insufficient or conflicting. No Entry, Stop Loss or Take Profit levels are invented.'}
                      </span>
                    </div>
                    {decision.missingConfirmations.length > 0 && (
                      <div className="decision-list-block">
                        <h4 className="ops-section-title">What confirmation is missing</h4>
                        <ul className="reason-list">
                          {decision.missingConfirmations.map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {decision.whatChangesDecision.length > 0 && (
                      <div className="decision-list-block">
                        <h4 className="ops-section-title">What price action would change the decision</h4>
                        <ul className="reason-list">
                          {decision.whatChangesDecision.map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}

                <div className="decision-reasons">
                  <h4 className="ops-section-title">Why RM selected {decision.action}</h4>
                  <ul className="reason-list">
                    {decision.explanation.slice(0, 5).map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              </section>
            )}

            <div className="ops-verdict">
              <div className="ops-verdict-left">
                <ActionBadge action={signal.signal} size="lg" />
                <div>
                  <div className="ops-verdict-label">RM OVERALL PAIR SIGNAL · {signal.timeframe}</div>
                  <div className="small mute">
                    {signal.valid
                      ? `${signal.counts.buy + signal.counts.sell} directional votes out of ${signal.strategies.length} strategies · condition: ${signal.marketCondition}`
                      : 'Verdict withheld until valid, fresh and sufficient market data is available'}
                  </div>
                </div>
              </div>
              <div className="ops-pills">
                <span className="pill pill-gold" data-testid="overall-signal-confidence">
                  {signal.confidence}% confidence
                </span>
                <span className="pill">{signal.marketCondition}</span>
                <span className="pill pill-blue">Composite score {signal.score >= 0 ? '+' : ''}{signal.score.toFixed(1)}</span>
                {signal.actionable && (
                  <span className="pill pill-green">Entry gate ±{signal.thresholds.entry}</span>
                )}
              </div>
            </div>

            {signal.valid && (
              <div className="ops-counts" data-testid="overall-signal-counts" aria-label="Strategy result counts">
                <div className="ops-count tone-buy">
                  <span>BUY</span>
                  <b>{signal.counts.buy}</b>
                </div>
                <div className="ops-count tone-sell">
                  <span>SELL</span>
                  <b>{signal.counts.sell}</b>
                </div>
                <div className="ops-count tone-wait">
                  <span>WAIT</span>
                  <b>{signal.counts.wait}</b>
                </div>
                <div className="ops-count">
                  <span>CONSOLIDATION</span>
                  <b>{signal.counts.consolidation}</b>
                </div>
                <div className="ops-count">
                  <span>NO SETUP</span>
                  <b>{signal.counts.noSetup}</b>
                </div>
                <div className="ops-count">
                  <span>INVALID</span>
                  <b>{signal.counts.invalid}</b>
                </div>
              </div>
            )}

            {signal.actionable && signal.levels ? (
              <div className="ops-levels" data-testid="overall-signal-levels">
                <h4 className="ops-section-title">Consensus trade levels on the chart</h4>
                <div className="trade-grid">
                  <div className="trade-cell tone-gold">
                    <span>Entry</span>
                    <b>{fmt(signal.levels.entry, digits)}</b>
                  </div>
                  <div className="trade-cell tone-bad">
                    <span>Stop Loss</span>
                    <b>{fmt(signal.levels.stopLoss, digits)}</b>
                  </div>
                  <div className="trade-cell tone-good">
                    <span>TP1</span>
                    <b>{fmt(signal.levels.tp1, digits)}</b>
                  </div>
                  <div className="trade-cell tone-good">
                    <span>TP2</span>
                    <b>{fmt(signal.levels.tp2, digits)}</b>
                  </div>
                  <div className="trade-cell tone-good">
                    <span>TP3</span>
                    <b>{fmt(signal.levels.tp3, digits)}</b>
                  </div>
                  <div className="trade-cell tone-blue">
                    <span>Risk : Reward</span>
                    <b>{signal.levels.riskReward.toFixed(2)} R</b>
                  </div>
                </div>
                <p className="small mute ops-level-note">
                  Consensus of {signal.levelSources.length} supporting strategies:{' '}
                  {signal.levelSources.slice(0, 5).join(', ')}
                  {signal.levelSources.length > 5 ? ` +${signal.levelSources.length - 5} more` : ''}. Only coherent
                  supporting setups contribute; no levels are invented.
                </p>
              </div>
            ) : signal.actionable ? (
              <div className="notice notice-tight">
                <span aria-hidden>⏳</span>
                <span>
                  <strong>{signal.signal}</strong> is supported by the strategy and timeframe analysis, but no chart
                  entry/SL/TP lines are drawn because fewer than two coherent supporting setups provided valid levels.
                </span>
              </div>
            ) : (
              <div className="notice notice-tight" data-testid="overall-signal-wait">
                <span aria-hidden>⏳</span>
                <span>
                  <strong>{signal.signal}.</strong>{' '}
                  {signal.blockReason ??
                    'The combined weighted evidence does not meet the directional entry threshold. No trade levels are plotted.'}
                </span>
              </div>
            )}

            <div className="ops-explanation">
              <h4 className="ops-section-title">Why the engine produced this result</h4>
              <ul className="reason-list ops-reasons">
                {signal.reasons.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>

            <details className="ops-details">
              <summary>How confidence and the score were calculated ({signal.confidence}%)</summary>
              <p className="small mute">{signal.confidenceExplanation}</p>
              <ul className="ops-parts">
                {signal.confidenceParts.map((part) => (
                  <li key={part.label}>
                    <b>
                      {part.label}: {part.points >= 0 ? '+' : ''}
                      {part.points}
                    </b>
                    <span> — {part.detail}</span>
                  </li>
                ))}
              </ul>
              {signal.valid && (
                <p className="small mute">
                  Weighted strategy score: BUY {signal.scoreParts.buyWeighted.toFixed(1)} vs SELL{' '}
                  {signal.scoreParts.sellWeighted.toFixed(1)} · structure {signal.scoreParts.structureComponent >= 0 ? '+' : ''}
                  {signal.scoreParts.structureComponent} · multi-timeframe {signal.scoreParts.mtfComponent >= 0 ? '+' : ''}
                  {signal.scoreParts.mtfComponent} · conflict ratio {(signal.scoreParts.conflictRatio * 100).toFixed(0)}% ·
                  composite {signal.score >= 0 ? '+' : ''}
                  {signal.score} (entry threshold ±{signal.thresholds.entry}; raw vote count is never used alone).
                </p>
              )}
            </details>

            <div className="ops-tf-block">
              <h4 className="ops-section-title">Multi-timeframe confirmation (M1 → W1)</h4>
              <p className="small mute" data-testid="overall-signal-timeframe-agreement">
                {signal.timeframeAgreement}
              </p>
              {signal.timeframeRows.length > 0 ? (
                <div className="ops-tf-grid" data-testid="overall-signal-timeframes">
                  {signal.timeframeRows.map((row) => {
                    const stanceLabel =
                      row.stance === 'agrees'
                        ? signal.actionable
                          ? 'agrees'
                          : 'neutral / agrees with WAIT'
                        : row.stance === 'conflicts'
                          ? signal.actionable
                            ? 'conflicts'
                            : 'unconfirmed directional bias'
                          : 'neutral';
                    return (
                      <div key={row.timeframe} className={`ops-tf-row stance-${row.stance}`} data-source={row.source ?? 'DEMO'}>
                        <div className="ops-tf-top">
                          <b>{row.timeframe}</b>
                          <ActionBadge action={row.signal} size="sm" />
                        </div>
                        <div className="ops-tf-meta small mute">
                          {row.confidence}% · weight ×{row.weight} · {row.condition}
                        </div>
                        <div className="ops-tf-meta small mute">
                          <SourceTag live={Boolean(row.isLive && row.source === 'LIVE')} label={row.isLive && row.source === 'LIVE' ? 'LIVE' : row.source === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'DEMO'} />
                          {' '}· Latest {row.latestCandleAt ?? '—'}
                        </div>
                        <div className={`ops-tf-stance small stance-${row.stance}`}>{stanceLabel}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="small mute">No usable timeframe series were available.</p>
              )}
              {signal.timeframeConflicts.length > 0 && (
                <ul className="ops-conflict-list small">
                  {signal.timeframeConflicts.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="combo-explain ops-explain">
              <div>
                <h4>
                  {signal.actionable
                    ? `Supporting strategies (${signal.supporting.length})`
                    : `Neutral / no directional vote (${signal.supporting.length})`}
                </h4>
                {signal.supporting.length ? <StrategyRows items={signal.supporting} /> : <p>None.</p>}
              </div>
              <div>
                <h4>
                  {signal.actionable
                    ? `Conflicting strategies (${signal.conflicting.length})`
                    : `Directional evidence conflicting with WAIT (${signal.conflicting.length})`}
                </h4>
                {signal.conflicting.length ? <StrategyRows items={signal.conflicting} /> : <p>None.</p>}
              </div>
            </div>

            <details className="ops-details" data-testid="overall-all-strategies">
              <summary>
                All {signal.strategies.length} strategy results (independent calculations)
              </summary>
              <div className="ops-all-grid">
                {signal.strategies.map((it) => (
                  <div key={it.id} className="ops-all-row">
                    <div className="ops-all-head">
                      <b>
                        #{it.number} {it.name}
                      </b>
                      <ActionBadge action={it.action} size="sm" />
                    </div>
                    <div className="small mute">
                      {it.category} · confidence {it.confidence}% · {it.condition}
                      {it.excludedReason ? ` · excluded: ${it.excludedReason}` : ` · weight ${it.weight.toFixed(2)}`}
                    </div>
                    <div className="small mute">
                      <SourceTag live={Boolean(it.isLive && it.source === 'LIVE')} label={it.isLive && it.source === 'LIVE' ? 'LIVE' : it.source === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'DEMO'} />
                      {' '}· Latest candle {it.latestCandleAt ?? '—'} · {it.candleCount ?? 0} candles
                    </div>
                    <div className="small ops-all-reason">{it.reasons[0]}</div>
                  </div>
                ))}
              </div>
            </details>
          </div>
        )}
      </Card>
    </div>
  );
}

export default function OverallPairSignal({ compact = false, state }: { compact?: boolean; state?: SignalState }) {
  const fallback = useOverallPairSignal();
  return <OverallPairSignalPanel compact={compact} state={state ?? fallback} />;
}
