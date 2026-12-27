// Application shell: branded sidebar (desktop), slide-out drawer (mobile),
// top bar with global pair search, current market-data mode badge and clock.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../state/AppContext';
import { ACTIVE_MARKETS } from '../../shared/activeMarkets.js';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  end?: boolean;
}

const I = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Trade',
    items: [
      { to: '/', label: 'Home', icon: I('M3 12l9-8 9 8M5 10v10h14V10'), end: true },
      { to: '/strategies', label: 'Strategies', icon: I('M4 5h16v4H4zM4 11h16v4H4zM4 17h16v2H4z') },
      { to: '/overall', label: 'Overall Pair Signal', icon: I('M4 19V5m0 14h16M8 15l3-4 3 2 4-6') },
      { to: '/combine', label: 'Combine 5 Strategies', icon: I('M4 6h4v12H4zM10 6h4v12h-4zM16 6h4v12h-4z') },
      { to: '/chart', label: 'Chart', icon: I('M4 18l4-6 4 3 8-10M4 6v12h16') },
      { to: '/alerts', label: 'Alerts', icon: I('M18 16V11a6 6 0 10-12 0v5l-2 3h16zM10 22h4') },
      { to: '/learning', label: 'AI Learning Center', icon: I('M4 19V5m0 14h16M8 15l3-4 3 2 4-6') },
    ],
  },
  {
    section: 'More analysis',
    items: [
      { to: '/combine', label: 'Combine 5 Strategies', icon: I('M4 6h4v12H4zM10 6h4v12h-4zM16 6h4v12h-4z') },
      { to: '/overall', label: 'Overall Pair Signal', icon: I('M4 19V5m0 14h16M8 15l3-4 3 2 4-6') },
      { to: '/top-down', label: 'Top-Down Analysis', icon: I('M12 3v18M5 7l7-4 7 4M5 7l7 4 7-4M5 17l7 4 7-4') },
      { to: '/analyse-all', label: 'Analyse All', icon: I('M4 19V5m0 14h16M8 15l3-4 3 2 4-6') },
      { to: '/compare', label: 'Compare Strategies', icon: I('M8 4v16M16 4v16M4 9h8M12 15h8') },
      { to: '/calculator', label: 'Calculator', icon: I('M6 3h12v18H6zM9 7h6M9 11h1M12 11h1M15 11h1M9 15h1M12 15h1M15 15h1') },
      { to: '/calendar', label: 'Calendar', icon: I('M4 6h16v14H4zM4 10h16M8 3v4M16 3v4') },
      { to: '/backtest', label: 'Backtesting', icon: I('M4 20V8M10 20V4M16 20v-9M22 20H2') },
      { to: '/journal', label: 'Journal', icon: I('M5 4h11l3 3v13H5zM9 9h6M9 13h6M9 17h4') },
    ],
  },
  {
    section: 'Account',
    items: [{ to: '/settings', label: 'Profile & Settings', icon: I('M12 12a4 4 0 100-8 4 4 0 000 8zM4 20c1.5-4 5-5 8-5s6.5 1 8 5') }],
  },
];

const BOTTOM_NAV = [
  { to: '/', label: 'Home', icon: I('M3 12l9-8 9 8M5 10v10h14V10'), end: true },
  { to: '/strategies', label: 'Strategies', icon: I('M4 5h16v4H4zM4 11h16v4H4zM4 17h16v2H4z') },
  { to: '/combine', label: 'Combine', icon: I('M4 6h4v12H4zM10 6h4v12h-4zM16 6h4v12h-4z') },
  { to: '/chart', label: 'Chart', icon: I('M4 18l4-6 4 3 8-10M4 6v12h16') },
  { to: '/alerts', label: 'Alerts', icon: I('M18 16V11a6 6 0 10-12 0v5l-2 3h16zM10 22h4') },
  { to: '/learning', label: 'Learn', icon: I('M4 19V5m0 14h16M8 15l3-4 3 2 4-6') },
];

function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`brand ${small ? 'brand-small' : ''}`}>
      <span className="brand-mark" aria-hidden>
        <span>RM</span>
      </span>
      <span className="brand-text">
        <span className="brand-name">RM TRADING</span>
        <span className="brand-sub">AI ANALYST</span>
      </span>
    </div>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { symbol, setInstrument, status, statusError, settings, alerts } = useApp();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [clock, setClock] = useState<string>('');
  const location = useLocation();
  const navigate = useNavigate();
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDrawerOpen(false);
    setSearchOpen(false);
    setQuery('');
  }, [location.pathname]);

  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  // Global search is intentionally limited to the three active markets.
  // The wider catalogue is kept in shared source for future expansion only.
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ACTIVE_MARKETS.filter(
      (m) =>
        !q ||
        m.symbol.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.categoryLabel.toLowerCase().includes(q)
    ).map((m) => ({
      symbol: m.symbol,
      name: m.name,
      market: m.market,
      category: m.categoryLabel,
      dataStatus: 'active',
      exchanges: [] as string[],
    }));
  }, [query]);

  const openCount = alerts.filter((a) => a.enabled && !a.triggeredAt).length;
  const live = Boolean(status?.liveConnected);

  const pick = (s: string, ex?: string | null) => {
    setInstrument(s, ex);
    setSearchOpen(false);
    setQuery('');
    navigate('/chart');
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${drawerOpen ? 'open' : ''}`} aria-label="Primary navigation">
        <div className="sidebar-top">
          <Logo />
          <button type="button" className="sidebar-close" onClick={() => setDrawerOpen(false)} aria-label="Close navigation">
            ✕
          </button>
        </div>
        <nav className="nav">
          {NAV.map((group) => (
            <div className="nav-group" key={group.section}>
              <span className="nav-section">{group.section}</span>
              {group.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  <span className="nav-icon">{it.icon}</span>
                  <span className="nav-label">{it.label}</span>
                  {it.to === '/alerts' && openCount > 0 && <span className="nav-count">{openCount}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className={`mode-box ${live ? 'live' : 'demo'}`}>
            <span className="mode-dot" />
            <div>
              <strong>{live ? 'LIVE DATA CONNECTED' : 'DEMO DATA MODE'}</strong>
              <small>{live ? 'Validated Twelve Data candles when connected' : 'DEMO candles · not live quotes'}</small>
            </div>
          </div>
          <p className="sidebar-disclaimer">Analytics only. No real-money order execution.</p>
        </div>
      </aside>

      {drawerOpen && <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)} aria-hidden />}

      <div className="main-col">
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" onClick={() => setDrawerOpen(true)} aria-label="Open navigation">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <div className="topbar-brand-mobile">
            <Logo small />
          </div>

          <div className="pair-search">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" />
            </svg>
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => window.setTimeout(() => setSearchOpen(false), 140)}
              placeholder={`Search active markets (EUR/USD, GBP/USD, XAU/USD)`}
              aria-label="Search all supported instruments by name, symbol or pair"
            />
            {searchOpen && (
              <div className="search-results" role="listbox">
                <div className="search-empty" style={{ borderBottom: "1px solid var(--line)", marginBottom: 4 }}>Showing {matches.length} active markets{query.trim() ? ` for “${query.trim()}”` : ""}</div>
                {matches.length === 0 && <div className="search-empty">{`No active market matches “${query}”. Only EUR/USD, GBP/USD and XAU/USD are supported.`}</div>}
                {matches.map((p) => (
                  <button
                    key={p.symbol}
                    type="button"
                    role="option"
                    aria-selected={p.symbol === symbol}
                    className={`search-item ${p.symbol === symbol ? 'active' : ''}`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pick(p.symbol, null)}
                  >
                    <strong>{p.symbol}</strong>
                    <span>{p.name} · {p.category}</span>
                    <em className="">ACTIVE</em>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="topbar-right">
            <span className={`status-chip ${live ? 'live' : 'demo'}`} title={status?.notice || statusError || ''}>
              <i />
              {live ? 'LIVE' : 'DEMO'}
            </span>
            <span className="clock" aria-label="Local time">{clock}</span>
            <button type="button" className="user-chip" onClick={() => navigate('/settings')} title="Profile & Settings">
              <span className="avatar">{(settings.displayName || 'T').slice(0, 1).toUpperCase()}</span>
              <span className="user-name">{settings.displayName || 'Trader'}</span>
            </button>
          </div>
        </header>

        <main className="content">{children}</main>

        <nav className="bottom-nav" aria-label="Quick navigation">
          {BOTTOM_NAV.map((it) => (
            <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => `bottom-nav-link ${isActive ? 'active' : ''}`}>
              <span className="bottom-nav-icon">{it.icon}</span>
              <span>{it.label}</span>
            </NavLink>
          ))}
        </nav>

        <footer className="app-footer">
          <span>RM TRADING AI ANALYST · Forex analytics terminal</span>
          <span>{live ? 'Live provider connected' : 'Demo data only — not live market quotes'} · No real-money execution · Educational use</span>
        </footer>
      </div>
    </div>
  );
}
