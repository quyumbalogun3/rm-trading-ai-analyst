// Economic calendar: session-based demo schedule with a clearly separated live
// slot. Because no live economic-calendar provider is connected, every event
// here is deterministic DEMO data for the current week and is labelled as such.

import { useMemo, useState } from 'react';
import { Card, DemoFlag, Stat } from '../components/ui';
import { useApp } from '../state/AppContext';

interface CalEvent {
  id: string;
  at: number; // epoch ms
  timeLabel: string;
  currency: string;
  title: string;
  impact: 'High' | 'Medium' | 'Low';
  actual: string;
  forecast: string;
  previous: string;
}

const IMPACT_CURRENCY = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'NZD', 'CHF'];
const TEMPLATES: { title: string; impact: CalEvent['impact']; base: string; dayOffset: number; hour: number }[] = [
  { title: 'CPI y/y', impact: 'High', base: '2.6%', dayOffset: 0, hour: 13 },
  { title: 'Non-Farm Payrolls', impact: 'High', base: '185K', dayOffset: 0, hour: 13 },
  { title: 'Unemployment Rate', impact: 'High', base: '4.1%', dayOffset: 1, hour: 13 },
  { title: 'Manufacturing PMI', impact: 'Medium', base: '51.2', dayOffset: 1, hour: 15 },
  { title: 'Retail Sales m/m', impact: 'Medium', base: '0.4%', dayOffset: 2, hour: 12 },
  { title: 'GDP q/q', impact: 'High', base: '0.3%', dayOffset: 2, hour: 9 },
  { title: 'Trade Balance', impact: 'Medium', base: '-$60B', dayOffset: 3, hour: 14 },
  { title: 'Interest Rate Decision', impact: 'High', base: '5.25%', dayOffset: 3, hour: 19 },
  { title: 'Services PMI', impact: 'Low', base: '53.4', dayOffset: 4, hour: 15 },
  { title: 'Consumer Confidence', impact: 'Medium', base: '101.5', dayOffset: 4, hour: 16 },
];

function buildWeek(start: Date): CalEvent[] {
  const out: CalEvent[] = [];
  const monday = new Date(start);
  const day = monday.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  monday.setDate(monday.getDate() + diff);
  monday.setHours(0, 0, 0, 0);
  let n = 0;
  for (const t of TEMPLATES) {
    for (let i = 0; i < 2; i++) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + t.dayOffset);
      d.setHours(t.hour, i === 0 ? 0 : 30, 0, 0);
      const ccy = IMPACT_CURRENCY[(t.dayOffset + i * 3 + n) % IMPACT_CURRENCY.length];
      const actual = i === 0 && d.getTime() <= start.getTime() ? t.base : '—';
      const forecast = t.base;
      const previous = i === 0 ? t.base : t.base;
      out.push({
        id: `ev-${n}`,
        at: d.getTime(),
        timeLabel: d.toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }),
        currency: ccy,
        title: t.title,
        impact: t.impact,
        actual,
        forecast,
        previous,
      });
      n++;
    }
  }
  out.sort((a, b) => a.at - b.at);
  return out;
}

export default function Calendar() {
  const { status } = useApp();
  const now = useMemo(() => new Date(), []);
  const events = useMemo(() => buildWeek(now), [now]);
  const [filter, setFilter] = useState<'all' | 'High' | 'Medium' | 'Low'>('all');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');

  const filtered = events.filter(
    (e) => (filter === 'all' || e.impact === filter) && (currencyFilter === 'ALL' || e.currency === currencyFilter)
  );
  const highCount = events.filter((e) => e.impact === 'High').length;
  const upcoming = events.filter((e) => e.at > now.getTime()).length;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Economic <span>Calendar</span>
          </h1>
          <p className="page-sub">Macroeconomic releases by currency and impact level for the current week, so setups can be checked against event risk.</p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
        </div>
      </div>

      <div className="notice notice-warn">
        <span aria-hidden>⚠</span>
        <span>
          <strong>Demo calendar.</strong> No live economic-calendar provider is connected yet. Events, actuals, forecasts and previous values below are deterministic placeholders
          — do not trade from them. The live integration slot is prepared in the API layer.
        </span>
      </div>

      <div className="stat-grid">
        <Stat label="Events this week" value={events.length} />
        <Stat label="High impact" value={highCount} tone="bad" />
        <Stat label="Upcoming" value={upcoming} tone="gold" />
        <Stat label="Currencies covered" value={IMPACT_CURRENCY.length} tone="blue" />
      </div>

      <Card
        title="This Week"
        subtitle="All times shown in your local timezone"
        right={
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <span className="mute small">Currency</span>
            <select value={currencyFilter} onChange={(e) => setCurrencyFilter(e.target.value)} aria-label="Filter currency">
              <option value="ALL">All currencies</option>
              {IMPACT_CURRENCY.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        }
      >
        <div className="chip-row" style={{ marginBottom: 12 }}>
          {(['all', 'High', 'Medium', 'Low'] as const).map((l) => (
            <button key={l} type="button" className={`chip ${filter === l ? 'active' : ''}`} aria-pressed={filter === l} onClick={() => setFilter(l)}>
              {l === 'all' ? 'All impact' : `${l} impact`}
            </button>
          ))}
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Currency</th>
                <th>Event</th>
                <th>Impact</th>
                <th>Actual</th>
                <th>Forecast</th>
                <th>Previous</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((e) => (
                <tr key={e.id} className={e.at <= now.getTime() ? 'past' : ''}>
                  <td className="mono small">{e.timeLabel}</td>
                  <td>
                    <span className="pill pill-gold">{e.currency}</span>
                  </td>
                  <td>{e.title}</td>
                  <td>
                    <span className={`impact impact-${e.impact.toLowerCase()}`}>{e.impact}</span>
                  </td>
                  <td className="mono">{e.actual}</td>
                  <td className="mono">{e.forecast}</td>
                  <td className="mono mute">{e.previous}</td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="mute" style={{ textAlign: 'center', padding: 24 }}>
                    No events match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
