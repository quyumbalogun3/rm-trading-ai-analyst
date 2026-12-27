// Price alerts: create above/below price alerts on any pair. Alerts are
// evaluated in this browser against the latest available (demo) quote and are
// stored locally. No push/email delivery until a real provider is connected.

import { useEffect, useState } from 'react';
import { Card, DemoFlag, Empty, fmt } from '../components/ui';
import { SymbolSelect } from '../components/controls';
import { useApp } from '../state/AppContext';
import { getPair } from '../../shared/pairs.js';

export default function Alerts() {
  const { alerts, addAlert, removeAlert, toggleAlert, quotes, ensureQuotes, symbol: contextSymbol, status, settings } = useApp();
  const [symbol, setSymbol] = useState(contextSymbol);
  const [condition, setCondition] = useState<'above' | 'below'>('above');
  const [price, setPrice] = useState<number>(1.09);
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const pairInfo = (getPair(symbol) ?? getPair('EUR/USD')) as { digits: number };

  useEffect(() => {
    const symbols = Array.from(new Set([symbol, ...alerts.map((a) => a.symbol)]));
    ensureQuotes(symbols);
  }, [symbol, alerts, ensureQuotes]);

  const quote = quotes[symbol];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!(price > 0)) {
      setFormError('Alert price must be greater than zero.');
      return;
    }
    setFormError(null);
    addAlert({ symbol, condition, price, note: note.trim(), enabled: true });
    setNote('');
  };

  const triggered = alerts.filter((a) => a.triggeredAt);
  const active = alerts.filter((a) => a.enabled && !a.triggeredAt);

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Price <span>Alerts</span>
          </h1>
          <p className="page-sub">Create above / below price alerts per pair. Alerts are checked in this browser against the latest available quote and saved locally.</p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
        </div>
      </div>

      <div className="notice notice-warn">
        <span aria-hidden>⚠</span>
        <span>
          <strong>Demo quotes only.</strong> Alert triggers are evaluated against the deterministic demo feed, not live market prices. Browser push, email and SMS delivery require a connected notification
          provider in a future release.
        </span>
      </div>

      <Card title="New Alert">
        <form onSubmit={submit}>
          <div className="form-grid">
            <SymbolSelect value={symbol} onChange={setSymbol} />
            <label className="field">
              <span className="field-label">Condition</span>
              <select value={condition} onChange={(e) => setCondition(e.target.value as 'above' | 'below')} aria-label="Alert condition">
                <option value="above">Price goes above</option>
                <option value="below">Price goes below</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Price</span>
              <input type="number" step="any" min="0" value={price} onChange={(e) => setPrice(Number(e.target.value))} />
            </label>
            <label className="field" style={{ gridColumn: 'span 2' }}>
              <span className="field-label">Note (optional)</span>
              <input type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={120} placeholder="e.g. Wait for retest of resistance" />
            </label>
          </div>
          <div className="row" style={{ marginTop: 12, justifyContent: 'space-between' }}>
            <span className="mute small">
              Current {symbol}: {quote ? `${fmt(quote.last, pairInfo.digits)} (${quote.source})` : 'quote unavailable'}
            </span>
            <button type="submit" className="btn btn-gold">
              + Create alert
            </button>
          </div>
          {formError && (
            <div className="error-box" role="alert" style={{ marginTop: 10 }}>
              {formError}
            </div>
          )}
        </form>
      </Card>

      <Card
        title="Alerts"
        subtitle={`${active.length} active · ${triggered.length} triggered · ${alerts.length} total`}
        pad={false}
      >
        {alerts.length === 0 ? (
          <div className="card-body">
            <Empty title="No alerts yet">Create an alert above to monitor a price level for any pair.</Empty>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Condition</th>
                  <th>Target price</th>
                  <th>Current</th>
                  <th>Status</th>
                  <th>Note</th>
                  <th>Enabled</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {alerts.map((a) => {
                  const p = getPair(a.symbol) as { digits: number } | undefined;
                  const d = p?.digits ?? 5;
                  const q = quotes[a.symbol];
                  return (
                    <tr key={a.id}>
                      <td className="mono">{a.symbol}</td>
                      <td>
                        <span className={`pill ${a.condition === 'above' ? 'pill-buy' : 'pill-sell'}`}>{a.condition === 'above' ? 'Above' : 'Below'}</span>
                      </td>
                      <td className="mono">{fmt(a.price, d)}</td>
                      <td className="mono">{q ? fmt(q.last, d) : '—'}</td>
                      <td>
                        {a.triggeredAt ? (
                          <span className="pill pill-win" title={`Triggered ${new Date(a.triggeredAt).toLocaleString()}`}>
                            Triggered
                          </span>
                        ) : a.enabled ? (
                          <span className="pill pill-gold">Watching</span>
                        ) : (
                          <span className="pill pill-mute">Paused</span>
                        )}
                      </td>
                      <td className="small">{a.note || '—'}</td>
                      <td>
                        <input type="checkbox" checked={a.enabled} onChange={() => toggleAlert(a.id)} aria-label={`Toggle alert for ${a.symbol} at ${a.price}`} />
                      </td>
                      <td>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => removeAlert(a.id)} aria-label={`Delete alert for ${a.symbol}`}>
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

      <p className="mute small">
        {settings.notifyAlerts ? 'In-app alert notifications are enabled in your settings. ' : 'In-app alert notifications are disabled in your settings. '}
        Saved alerts will remain available after a reload on this device.
      </p>
    </div>
  );
}
