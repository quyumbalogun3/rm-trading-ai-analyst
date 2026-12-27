// User profile & settings: stored only in this browser's localStorage.

import { useState } from 'react';
import { Card, Stat } from '../components/ui';
import { SymbolSelect, TimeframeSelector } from '../components/controls';
import { useApp } from '../state/AppContext';
import type { TimeframeId } from '../engine/types';
import { TIMEFRAMES } from '../../shared/timeframes.js';

export default function Settings() {
  const { settings, updateSettings, resetLocalData, journal, alerts, status, statusError } = useApp();
  const [savedFlash, setSavedFlash] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const flash = () => {
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1600);
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Profile &amp; <span>Settings</span>
          </h1>
          <p className="page-sub">Personalise the terminal defaults used by the dashboard, calculator, journal and alerts. All values are stored locally in this browser.</p>
        </div>
        <div className="page-actions">
          {savedFlash && <span className="pill pill-win">Saved ✓</span>}
        </div>
      </div>

      <div className="two-col">
        <Card title="Trader Profile" subtitle="Shown in the terminal header and used for calculator defaults">
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Display name</span>
              <input
                type="text"
                value={settings.displayName}
                maxLength={40}
                onChange={(e) => {
                  updateSettings({ displayName: e.target.value });
                  flash();
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Experience level</span>
              <select
                value={settings.experience}
                onChange={(e) => {
                  updateSettings({ experience: e.target.value as typeof settings.experience });
                  flash();
                }}
                aria-label="Experience level"
              >
                {['Beginner', 'Intermediate', 'Advanced', 'Professional'].map((x) => (
                  <option key={x} value={x}>
                    {x}
                  </option>
                ))}
              </select>
            </label>
            <SymbolSelect
              value={settings.defaultSymbol}
              onChange={(s) => {
                updateSettings({ defaultSymbol: s });
                flash();
              }}
              label="Default currency pair"
            />
            <div className="field">
              <span className="field-label">Default timeframe</span>
              <TimeframeSelector
                value={settings.defaultTimeframe}
                onChange={(t: TimeframeId) => {
                  updateSettings({ defaultTimeframe: t });
                  flash();
                }}
              />
            </div>
            <label className="field">
              <span className="field-label">Account balance ({settings.accountCurrency})</span>
              <input
                type="number"
                min={0}
                step={100}
                value={settings.accountBalance}
                onChange={(e) => {
                  updateSettings({ accountBalance: Math.max(0, Number(e.target.value) || 0) });
                  flash();
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Risk per trade (%)</span>
              <input
                type="number"
                min={0}
                max={100}
                step={0.1}
                value={settings.riskPercent}
                onChange={(e) => {
                  updateSettings({ riskPercent: Math.max(0, Number(e.target.value) || 0) });
                  flash();
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Leverage (1:x) for margin calculator</span>
              <input
                type="number"
                min={1}
                max={1000}
                step={1}
                value={settings.leverage}
                onChange={(e) => {
                  updateSettings({ leverage: Math.max(1, Number(e.target.value) || 1) });
                  flash();
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Account currency</span>
              <select
                value={settings.accountCurrency}
                onChange={(e) => {
                  updateSettings({ accountCurrency: e.target.value });
                  flash();
                }}
                aria-label="Account currency"
              >
                {['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </Card>

        <Card title="Terminal Preferences">
          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.notifyAlerts}
              onChange={(e) => {
                updateSettings({ notifyAlerts: e.target.checked });
                flash();
              }}
            />
            <span>
              <strong>Alert notifications</strong>
              <span className="mute small"> Show triggered price alerts in the interface.</span>
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={settings.compactWatchlist}
              onChange={(e) => {
                updateSettings({ compactWatchlist: e.target.checked });
                flash();
              }}
            />
            <span>
              <strong>Compact watchlist</strong>
              <span className="mute small"> Show fewer pair rows on the dashboard watchlist.</span>
            </span>
          </label>

          <div className="stat-grid" style={{ marginTop: 16 }}>
            <Stat label="Journal entries" value={journal.length} />
            <Stat label="Saved alerts" value={alerts.length} />
            <Stat label="Timeframes supported" value={TIMEFRAMES.length} tone="blue" />
          </div>

          <div className="notice" style={{ marginTop: 16 }}>
            <span aria-hidden>ℹ</span>
            <span>
              Signed in locally as <strong>{settings.displayName || 'Trader'}</strong>. There is no account backend — clearing browser storage removes your journal, alerts and settings.
            </span>
          </div>

          <div style={{ marginTop: 16 }}>
            {!confirmReset ? (
              <button type="button" className="btn btn-danger btn-sm" onClick={() => setConfirmReset(true)}>
                Reset all local data…
              </button>
            ) : (
              <div className="row">
                <span className="mute small">This permanently clears journal, alerts and settings on this device.</span>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    resetLocalData();
                    setConfirmReset(false);
                  }}
                >
                  Confirm reset
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmReset(false)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card title="Market Data & Connection Status">
        {status ? (
          <div className="form-grid">
            <Stat label="Data mode" value={status.mode === 'live' ? 'Live provider' : 'Demo (deterministic)'} tone={status.mode === 'live' ? 'good' : 'gold'} />
            <Stat label="Live integration" value={status.liveConnected ? 'Connected' : 'Not connected'} tone={status.liveConnected ? 'good' : 'neutral'} />
            <Stat label="Provider" value={status.providers.map((p) => p.name).join(', ') || 'Built-in demo generator'} />
          </div>
        ) : (
          <p className="mute">{statusError ? `Unable to reach the market API: ${statusError}` : 'Checking market data status…'}</p>
        )}
        {status && <p className="mute small" style={{ marginTop: 10 }}>{status.notice}</p>}
        <p className="mute small" style={{ marginTop: 10 }}>
          To connect a live forex data provider later, set the server environment variables documented in README.md. No live data is faked: until a provider is configured, all prices and analytics are clearly
          labelled DEMO.
        </p>
      </Card>
    </div>
  );
}
