// Trading journal: manually log closed or open trades (stored in this browser
// only) and review performance statistics.

import { useMemo, useState } from 'react';
import { Card, Empty, Stat, fmt } from '../components/ui';
import { SymbolSelect } from '../components/controls';
import { useApp } from '../state/AppContext';
import { PAIRS, getPair } from '../../shared/pairs.js';

export default function Journal() {
  const { journal, addJournal, removeJournal, settings, symbol: contextSymbol } = useApp();
  const [symbol, setSymbol] = useState(contextSymbol);
  const [direction, setDirection] = useState<'BUY' | 'SELL'>('BUY');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [entry, setEntry] = useState<number>(1.085);
  const [exit, setExit] = useState<number>(1.088);
  const [lots, setLots] = useState<number>(0.1);
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [strategyTag, setStrategyTag] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const pairInfo = (getPair(symbol) ?? getPair('EUR/USD')) as { digits: number; pipSize: number; quote: string; base: string };

  const computed = useMemo(() => {
    const pipSize = pairInfo.pipSize || 0.0001;
    const diff = exit - entry;
    const dir = direction === 'BUY' ? 1 : -1;
    const pips = (diff * dir) / pipSize;
    // USD-quoted pairs ≈ $10/pip per standard lot; JPY quotes convert.
    let pipValueUsd = 10;
    if (pairInfo.quote === 'JPY') pipValueUsd = (100000 * pipSize) / Math.max(exit, 0.0001);
    const pnl = pips * pipValueUsd * lots;
    return { pips, pnl };
  }, [exit, entry, direction, lots, pairInfo]);

  const summary = useMemo(() => {
    const closed = journal;
    const wins = closed.filter((t) => t.pnl > 0);
    const losses = closed.filter((t) => t.pnl < 0);
    const totalPnl = closed.reduce((s, t) => s + t.pnl, 0);
    const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
    const totalPips = closed.reduce((s, t) => s + t.pips, 0);
    const avgWin = wins.length > 0 ? grossWin / wins.length : 0;
    const avgLoss = losses.length > 0 ? grossLoss / losses.length : 0;
    return {
      count: closed.length,
      wins: wins.length,
      losses: losses.length,
      winRate: closed.length > 0 ? (wins.length / closed.length) * 100 : 0,
      totalPnl,
      totalPips,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0,
      avgWin,
      avgLoss,
    };
  }, [journal]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(entry > 0) || !(exit > 0) || !(lots > 0)) {
      setFormError('Entry, exit and lots must be positive numbers.');
      return;
    }
    setFormError(null);
    addJournal({
      date,
      symbol,
      direction,
      entry,
      exit,
      lots,
      stopLoss: stopLoss ? Number(stopLoss) : undefined,
      takeProfit: takeProfit ? Number(takeProfit) : undefined,
      pips: Number(computed.pips.toFixed(1)),
      pnl: Number(computed.pnl.toFixed(2)),
      strategy: strategyTag || undefined,
      notes,
    });
    setNotes('');
    setStrategyTag('');
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Trading <span>Journal</span>
          </h1>
          <p className="page-sub">
            Log trades you have taken and review your own performance. Entries are saved locally in this browser — no account sync, no broker connection.
          </p>
        </div>
      </div>

      <div className="stat-grid">
        <Stat label="Journal entries" value={summary.count} />
        <Stat label="Win rate" value={`${summary.winRate.toFixed(1)}%`} tone={summary.winRate >= 50 ? 'good' : 'neutral'} sub={`${summary.wins}W / ${summary.losses}L`} />
        <Stat label="Net P&L" value={`${fmt(summary.totalPnl, 2)} ${settings.accountCurrency}`} tone={summary.totalPnl >= 0 ? 'good' : 'bad'} />
        <Stat label="Net pips" value={`${summary.totalPips >= 0 ? '+' : ''}${summary.totalPips.toFixed(1)}`} tone={summary.totalPips >= 0 ? 'good' : 'bad'} />
        <Stat label="Profit factor" value={summary.profitFactor === null ? '∞' : summary.profitFactor.toFixed(2)} tone={summary.profitFactor === null || summary.profitFactor >= 1 ? 'good' : 'bad'} />
        <Stat label="Avg win / avg loss" value={`${fmt(summary.avgWin, 2)} / ${fmt(summary.avgLoss, 2)}`} tone="blue" />
      </div>

      <Card title="Add Journal Entry" subtitle="Manual trade record — values are your own">
        <form onSubmit={submit}>
          <div className="form-grid">
            <SymbolSelect value={symbol} onChange={setSymbol} />
            <label className="field">
              <span className="field-label">Direction</span>
              <select value={direction} onChange={(e) => setDirection(e.target.value as 'BUY' | 'SELL')} aria-label="Direction">
                <option value="BUY">BUY (long)</option>
                <option value="SELL">SELL (short)</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Date</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">Entry price</span>
              <input type="number" step="any" value={entry} onChange={(e) => setEntry(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Exit price</span>
              <input type="number" step="any" value={exit} onChange={(e) => setExit(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Lots</span>
              <input type="number" step="0.01" min="0.01" value={lots} onChange={(e) => setLots(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Stop loss (optional)</span>
              <input type="number" step="any" value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} placeholder="e.g. 1.0800" />
            </label>
            <label className="field">
              <span className="field-label">Take profit (optional)</span>
              <input type="number" step="any" value={takeProfit} onChange={(e) => setTakeProfit(e.target.value)} placeholder="e.g. 1.0950" />
            </label>
            <label className="field">
              <span className="field-label">Strategy / setup tag (optional)</span>
              <input type="text" value={strategyTag} onChange={(e) => setStrategyTag(e.target.value)} placeholder="e.g. EMA Pullback" maxLength={60} />
            </label>
            <label className="field" style={{ gridColumn: 'span 2' }}>
              <span className="field-label">Notes</span>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What worked, what to improve…" maxLength={500} />
            </label>
          </div>

          <div className="row" style={{ marginTop: 12, justifyContent: 'space-between' }}>
            <div className="row">
              <span className="mute small">
                Computed: <strong className={computed.pips >= 0 ? 'up' : 'down'}>{computed.pips >= 0 ? '+' : ''}{computed.pips.toFixed(1)} pips</strong> ·{' '}
                <strong className={computed.pnl >= 0 ? 'up' : 'down'}>{fmt(computed.pnl, 2)} {settings.accountCurrency}</strong>
              </span>
            </div>
            <button type="submit" className="btn btn-gold">
              + Add entry
            </button>
          </div>
          {formError && (
            <div className="error-box" role="alert" style={{ marginTop: 10 }}>
              {formError}
            </div>
          )}
        </form>
      </Card>

      <Card title="Journal Entries" subtitle={`${journal.length} saved in this browser`} pad={false}>
        {journal.length === 0 ? (
          <div className="card-body">
            <Empty title="No journal entries yet">Add your first trade above — nothing leaves this browser.</Empty>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Symbol</th>
                  <th>Dir</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Lots</th>
                  <th>Pips</th>
                  <th>P&L</th>
                  <th>Strategy</th>
                  <th>Notes</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {journal.map((j) => {
                  const p = getPair(j.symbol) as { digits: number } | undefined;
                  const d = p?.digits ?? 5;
                  return (
                    <tr key={j.id}>
                      <td className="mono small">{j.date}</td>
                      <td className="mono">{j.symbol}</td>
                      <td>
                        <span className={`pill ${j.direction === 'BUY' ? 'pill-buy' : 'pill-sell'}`}>{j.direction}</span>
                      </td>
                      <td className="mono">{fmt(j.entry, d)}</td>
                      <td className="mono">{fmt(j.exit, d)}</td>
                      <td className="mono">{j.lots}</td>
                      <td className={`mono ${j.pips >= 0 ? 'up' : 'down'}`}>
                        {j.pips >= 0 ? '+' : ''}
                        {j.pips.toFixed(1)}
                      </td>
                      <td className={`mono ${j.pnl >= 0 ? 'up' : 'down'}`}>
                        {j.pnl >= 0 ? '+' : ''}
                        {fmt(j.pnl, 2)}
                      </td>
                      <td className="small">{j.strategy ?? '—'}</td>
                      <td className="small mute" style={{ maxWidth: 240 }}>
                        {j.notes || '—'}
                      </td>
                      <td>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => removeJournal(j.id)} aria-label={`Delete journal entry ${j.id}`}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

void PAIRS;
