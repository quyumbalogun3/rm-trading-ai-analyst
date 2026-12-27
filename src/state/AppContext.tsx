// Global application state: market data context (selected pair, timeframe,
// market status), persistent settings, trading journal and price alerts.
// All persistence is browser localStorage only — there is no account backend.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { fetchMarketStatus, fetchQuote, type MarketStatus, type QuotePayload } from '../api/client';
import { loadCandles } from '../api/marketCache';
import type { Candle, TimeframeId } from '../engine/types';
import { getPair } from '../../shared/pairs.js';

export type PairInfo = {
  symbol: string;
  base: string;
  quote: string;
  group: 'major' | 'minor' | 'exotic' | 'crypto';
  digits: number;
  pipSize: number;
  demoBase: number;
  name: string;
};

export interface QuoteState {
  source: 'DEMO' | 'LIVE';
  isLive: boolean;
  last: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
  open: number;
}

export interface Settings {
  displayName: string;
  experience: 'Beginner' | 'Intermediate' | 'Advanced' | 'Professional';
  defaultSymbol: string;
  defaultTimeframe: TimeframeId;
  accountBalance: number;
  riskPercent: number;
  leverage: number;
  accountCurrency: string;
  notifyAlerts: boolean;
  compactWatchlist: boolean;
}

export interface JournalEntry {
  id: string;
  date: string;
  symbol: string;
  direction: 'BUY' | 'SELL';
  entry: number;
  exit: number;
  lots: number;
  stopLoss?: number;
  takeProfit?: number;
  pips: number;
  pnl: number;
  strategy?: string;
  notes: string;
  createdAt: string;
}

export interface AlertRule {
  id: string;
  symbol: string;
  condition: 'above' | 'below';
  price: number;
  note: string;
  enabled: boolean;
  createdAt: string;
  triggeredAt?: string;
}

interface AppState {
  symbol: string;
  setSymbol: (s: string) => void;
  pair: PairInfo;
  timeframe: TimeframeId;
  setTimeframe: (t: TimeframeId) => void;
  status: MarketStatus | null;
  statusError: string | null;
  candles: Candle[];
  candlesLoading: boolean;
  candlesError: string | null;
  reloadCandles: () => void;
  quotes: Record<string, QuoteState>;
  ensureQuotes: (symbols: string[]) => void;
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  journal: JournalEntry[];
  addJournal: (e: Omit<JournalEntry, 'id' | 'createdAt'>) => void;
  removeJournal: (id: string) => void;
  alerts: AlertRule[];
  addAlert: (a: Omit<AlertRule, 'id' | 'createdAt' | 'triggeredAt'>) => void;
  removeAlert: (id: string) => void;
  toggleAlert: (id: string) => void;
  resetLocalData: () => void;
}

const DEFAULT_SETTINGS: Settings = {
  displayName: 'Trader',
  experience: 'Intermediate',
  defaultSymbol: 'EUR/USD',
  defaultTimeframe: 'H1',
  accountBalance: 10000,
  riskPercent: 1,
  leverage: 100,
  accountCurrency: 'USD',
  notifyAlerts: true,
  compactWatchlist: false,
};

const LS_SETTINGS = 'rmta.settings.v1';
const LS_JOURNAL = 'rmta.journal.v1';
const LS_ALERTS = 'rmta.alerts.v1';

function readLS<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as object) } as T;
  } catch {
    return fallback;
  }
}

function readLSArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(() => readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS));
  const [journal, setJournal] = useState<JournalEntry[]>(() => readLSArray<JournalEntry>(LS_JOURNAL));
  const [alerts, setAlerts] = useState<AlertRule[]>(() => readLSArray<AlertRule>(LS_ALERTS));

  const [symbol, setSymbol] = useState<string>(() => {
    const s = readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS).defaultSymbol;
    return getPair(s) ? s : 'EUR/USD';
  });
  const [timeframe, setTimeframe] = useState<TimeframeId>(() => {
    const t = readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS).defaultTimeframe;
    return t || 'H1';
  });

  const [status, setStatus] = useState<MarketStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState<boolean>(true);
  const [candlesError, setCandlesError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [quotes, setQuotes] = useState<Record<string, QuoteState>>({});

  const pair = (getPair(symbol) ?? getPair('EUR/USD')) as PairInfo;

  // Persist slices
  useEffect(() => {
    try {
      localStorage.setItem(LS_SETTINGS, JSON.stringify(settings));
    } catch {
      /* storage unavailable */
    }
  }, [settings]);
  useEffect(() => {
    try {
      localStorage.setItem(LS_JOURNAL, JSON.stringify(journal));
    } catch {
      /* storage unavailable */
    }
  }, [journal]);
  useEffect(() => {
    try {
      localStorage.setItem(LS_ALERTS, JSON.stringify(alerts));
    } catch {
      /* storage unavailable */
    }
  }, [alerts]);

  // Market status
  useEffect(() => {
    let alive = true;
    fetchMarketStatus()
      .then((s) => {
        if (!alive) return;
        setStatus(s);
        setStatusError(null);
      })
      .catch((e: Error) => {
        if (alive) setStatusError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [reloadTick]);

  // Candles for the selected pair & timeframe
  useEffect(() => {
    let alive = true;
    setCandlesLoading(true);
    setCandlesError(null);
    // Clear the previous pair's candles so the chart and strategy never run on
    // stale data from another symbol/timeframe while the new series loads.
    setCandles([]);
    loadCandles(symbol, timeframe, 420, reloadTick > 0)
      .then((payload) => {
        if (!alive) return;
        setCandles(payload.candles);
        setCandlesLoading(false);
      })
      .catch((e: Error) => {
        if (!alive) return;
        setCandlesError(e.message);
        setCandlesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [symbol, timeframe, reloadTick]);

  const reloadCandles = useCallback(() => setReloadTick((t) => t + 1), []);

  // Quotes for overview cards / watchlist
  const ensureQuotes = useCallback((symbols: string[]) => {
    const missing = symbols.filter((s) => !quotes[s]);
    if (missing.length === 0) return;
    for (const sym of missing) {
      fetchQuote(sym)
        .then((q: QuotePayload) => {
          setQuotes((prev) => ({
            ...prev,
            [sym]: {
              source: q.source,
              isLive: q.isLive,
              last: q.last,
              change: q.change,
              changePct: q.changePct,
              high: q.high,
              low: q.low,
              open: q.open,
            },
          }));
        })
        .catch(() => {
          /* leave undefined; card shows unavailable */
        });
    }
  }, [quotes]);

  // Live updates for the active pair's quote (derived from the last candle so
  // the dashboard quote always matches the chart series).
  useEffect(() => {
    if (candles.length === 0) return;
    const last = candles[candles.length - 1];
    const openRef = candles[Math.max(0, candles.length - 24)].open;
    const change = last.close - openRef;
    setQuotes((prev) => ({
      ...prev,
      [symbol]: {
        source: 'DEMO',
        isLive: false,
        last: last.close,
        change,
        changePct: openRef ? (change / openRef) * 100 : 0,
        high: Math.max(...candles.slice(-24).map((c) => c.high)),
        low: Math.min(...candles.slice(-24).map((c) => c.low)),
        open: openRef,
      },
    }));
  }, [candles, symbol]);

  // Evaluate alerts against the newest demo prices we know about.
  useEffect(() => {
    setAlerts((prev) => {
      let changed = false;
      const next = prev.map((a) => {
        if (!a.enabled || !quotes[a.symbol]) return a;
        const q = quotes[a.symbol];
        const hit = a.condition === 'above' ? q.last >= a.price : q.last <= a.price;
        if (hit && !a.triggeredAt) {
          changed = true;
          return { ...a, triggeredAt: new Date().toISOString() };
        }
        if (!hit && a.triggeredAt) {
          changed = true;
          const { triggeredAt: _drop, ...rest } = a;
          return rest;
        }
        return a;
      });
      return changed ? next : prev;
    });
  }, [quotes]);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => ({ ...s, ...patch }));
  }, []);

  const addJournal = useCallback((e: Omit<JournalEntry, 'id' | 'createdAt'>) => {
    setJournal((list) => [
      { ...e, id: `j_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, createdAt: new Date().toISOString() },
      ...list,
    ]);
  }, []);

  const removeJournal = useCallback((id: string) => setJournal((list) => list.filter((x) => x.id !== id)), []);

  const addAlert = useCallback((a: Omit<AlertRule, 'id' | 'createdAt' | 'triggeredAt'>) => {
    setAlerts((list) => [
      { ...a, id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, createdAt: new Date().toISOString() },
      ...list,
    ]);
  }, []);

  const removeAlert = useCallback((id: string) => setAlerts((list) => list.filter((x) => x.id !== id)), []);

  const toggleAlert = useCallback((id: string) => {
    setAlerts((list) => list.map((a) => (a.id === id ? { ...a, enabled: !a.enabled } : a)));
  }, []);

  const resetLocalData = useCallback(() => {
    try {
      localStorage.removeItem(LS_SETTINGS);
      localStorage.removeItem(LS_JOURNAL);
      localStorage.removeItem(LS_ALERTS);
    } catch {
      /* ignore */
    }
    setSettings(DEFAULT_SETTINGS);
    setJournal([]);
    setAlerts([]);
  }, []);

  const value = useMemo<AppState>(
    () => ({
      symbol,
      setSymbol,
      pair,
      timeframe,
      setTimeframe,
      status,
      statusError,
      candles,
      candlesLoading,
      candlesError,
      reloadCandles,
      quotes,
      ensureQuotes,
      settings,
      updateSettings,
      journal,
      addJournal,
      removeJournal,
      alerts,
      addAlert,
      removeAlert,
      toggleAlert,
      resetLocalData,
    }),
    [
      symbol,
      pair,
      timeframe,
      status,
      statusError,
      candles,
      candlesLoading,
      candlesError,
      reloadCandles,
      quotes,
      ensureQuotes,
      settings,
      updateSettings,
      journal,
      addJournal,
      removeJournal,
      alerts,
      addAlert,
      removeAlert,
      toggleAlert,
      resetLocalData,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
