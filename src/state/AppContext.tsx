// Global application state: market data context (selected pair, timeframe,
// market status), persistent settings, trading journal and price alerts.
// All persistence is browser localStorage only — there is no account backend.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  fetchInstruments,
  fetchMarketStatus,
  fetchQuote,
  type InstrumentCatalog,
  type InstrumentRecord,
  type MarketStatus,
  type QuotePayload,
} from '../api/client';
import { loadCandles } from '../api/marketCache';
import type { Candle, TimeframeId } from '../engine/types';
import { staticInstruments } from '../../shared/pairs.js';
import { activeCategoriesFrom, isActiveSymbol, normalizeSymbol, restrictToActiveMarkets } from '../../shared/activeMarkets.js';

// PairInfo is the legacy chart/engine view of the selected instrument. Dynamic
// discoveries carry extra metadata (sources, liquidity, warnings, listings)
// while keeping the fields every existing page already expects.
export type PairInfo = {
  symbol: string;
  base: string;
  quote: string;
  group: string;
  category: string;
  market: 'forex' | 'crypto';
  digits: number;
  pipSize: number;
  demoBase: number;
  name: string;
  referencePrice: number | null;
  referenceSource: string;
  exchanges: string[];
  exchangeListings: InstrumentRecord['exchangeListings'];
  primaryExchange: string | null;
  liquidity: InstrumentRecord['liquidity'];
  liquidityBasis: string;
  vol24hUsd: number | null;
  dataStatus: string;
  liveDataAvailable: boolean;
  dataWarning: string | null;
  sources: string[];
  listedAt: string | null;
  rank: number | null;
};

const FALLBACK_INSTRUMENTS = restrictToActiveMarkets(staticInstruments() as unknown as InstrumentRecord[]);

const FALLBACK_CATALOG: InstrumentCatalog = {
  source: 'active-markets-fallback',
  generatedAt: '',
  liveDataConnected: false,
  staticCount: FALLBACK_INSTRUMENTS.length,
  dynamicCount: 0,
  total: FALLBACK_INSTRUMENTS.length,
  categories: activeCategoriesFrom(FALLBACK_INSTRUMENTS),
  exchanges: [],
  providers: [],
  instruments: FALLBACK_INSTRUMENTS,
};

function placeholderInstrument(symbol: string, exchange: string | null): InstrumentRecord {
  const [baseRaw, quoteRaw] = String(symbol || 'EUR/USD').split('/');
  const base = baseRaw || symbol;
  const quote = quoteRaw || 'USD';
  return {
    symbol,
    base,
    quote,
    name: symbol,
    market: 'forex',
    group: 'major',
    category: 'loading',
    digits: quote === 'JPY' ? 3 : 5,
    pipSize: quote === 'JPY' ? 0.01 : 0.0001,
    demoBase: null,
    referencePrice: null,
    referenceSource: 'pending',
    exchanges: exchange ? [exchange] : [],
    exchangeListings: [],
    primaryExchange: exchange,
    liquidity: 'unknown',
    liquidityBasis: 'pending',
    vol24hUsd: null,
    dataStatus: 'loading',
    liveDataAvailable: false,
    dataWarning: 'Loading instrument details from the catalogue...',
    sources: ['pending'],
    listedAt: null,
    rank: null,
  };
}

function instrumentToPair(inst: InstrumentRecord): PairInfo {
  const demoBase = Number.isFinite(inst.demoBase) ? Number(inst.demoBase) : 0;
  const market: 'forex' | 'crypto' = inst.market === 'crypto' ? 'crypto' : 'forex';
  return {
    symbol: inst.symbol,
    base: inst.base,
    quote: inst.quote,
    group: inst.group || (market === 'crypto' ? 'crypto' : 'major'),
    category: inst.category || inst.group,
    market,
    digits: Number.isFinite(inst.digits) ? inst.digits : market === 'crypto' ? 4 : 5,
    pipSize: Number.isFinite(inst.pipSize) && inst.pipSize > 0 ? inst.pipSize : market === 'crypto' ? 0.01 : 0.0001,
    demoBase,
    name: inst.name || inst.symbol,
    referencePrice: inst.referencePrice ?? null,
    referenceSource: inst.referenceSource || 'unknown',
    exchanges: Array.isArray(inst.exchanges) ? inst.exchanges : [],
    exchangeListings: Array.isArray(inst.exchangeListings) ? inst.exchangeListings : [],
    primaryExchange: inst.primaryExchange ?? null,
    liquidity: inst.liquidity || 'unknown',
    liquidityBasis: inst.liquidityBasis || '',
    vol24hUsd: inst.vol24hUsd ?? null,
    dataStatus: inst.dataStatus || 'unavailable',
    liveDataAvailable: Boolean(inst.liveDataAvailable),
    dataWarning: inst.dataWarning ?? null,
    sources: Array.isArray(inst.sources) ? inst.sources : [],
    listedAt: inst.listedAt ?? null,
    rank: inst.rank ?? null,
  };
}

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
  exchange: string | null;
  setExchange: (ex: string | null) => void;
  setInstrument: (symbol: string, exchange?: string | null) => void;
  pair: PairInfo;
  instrument: InstrumentRecord;
  catalog: InstrumentCatalog;
  catalogLoading: boolean;
  catalogError: string | null;
  refreshCatalog: () => void;
  timeframe: TimeframeId;
  setTimeframe: (t: TimeframeId) => void;
  status: MarketStatus | null;
  statusError: string | null;
  candles: Candle[];
  candleSource: 'DEMO' | 'LIVE';
  candleNote: string | null;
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
const LS_SELECTION = 'rmta.selection.v2';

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

function normalizeExchangeId(ex: string | null | undefined): string | null {
  const value = typeof ex === 'string' ? ex.trim().toLowerCase() : '';
  return value || null;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(() => {
    const loaded = readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS);
    const defaultSymbol = normalizeSymbol(loaded.defaultSymbol);
    return isActiveSymbol(defaultSymbol) ? { ...loaded, defaultSymbol } : { ...loaded, defaultSymbol: 'EUR/USD' };
  });
  const [journal, setJournal] = useState<JournalEntry[]>(() => readLSArray<JournalEntry>(LS_JOURNAL));
  const [alerts, setAlerts] = useState<AlertRule[]>(() => readLSArray<AlertRule>(LS_ALERTS));

  const [catalog, setCatalog] = useState<InstrumentCatalog>(FALLBACK_CATALOG);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selection, setSelection] = useState<{ symbol: string; exchange: string | null }>(() => {
    const settings0 = readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS);
    const saved = readLS<{ symbol?: string; exchange?: string | null }>(LS_SELECTION, {});
    const fallbackSymbol = isActiveSymbol(settings0.defaultSymbol) ? normalizeSymbol(settings0.defaultSymbol) : 'EUR/USD';
    const savedSymbol = typeof saved.symbol === 'string' ? normalizeSymbol(saved.symbol) : '';
    const sym = isActiveSymbol(savedSymbol) ? savedSymbol : fallbackSymbol;
    return { symbol: sym, exchange: null };
  });
  const { symbol, exchange } = selection;

  const [timeframe, setTimeframe] = useState<TimeframeId>(() => {
    const t = readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS).defaultTimeframe;
    return t || 'H1';
  });

  const [status, setStatus] = useState<MarketStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candleSource, setCandleSource] = useState<'DEMO' | 'LIVE'>('DEMO');
  const [candleNote, setCandleNote] = useState<string | null>(null);
  const [candlesLoading, setCandlesLoading] = useState<boolean>(true);
  const [candlesError, setCandlesError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [quotes, setQuotes] = useState<Record<string, QuoteState>>({});
  const candleLiveRef = useRef(false);
  const candleNoteRef = useRef<string | null>(null);

  const instrument = useMemo<InstrumentRecord>(() => {
    const found = catalog.instruments.find((i) => i.symbol === symbol);
    if (found) return found;
    const builtIn = FALLBACK_INSTRUMENTS.find((i) => i.symbol === symbol);
    if (builtIn) return builtIn;
    return placeholderInstrument(symbol, exchange);
  }, [catalog, symbol, exchange]);

  const pair = useMemo<PairInfo>(() => instrumentToPair(instrument), [instrument]);

  const fetchCatalog = useCallback((force = false) => {
    setCatalogLoading(true);
    setCatalogError(null);
    fetchInstruments(force)
      .then((cat) => {
        const scoped = restrictToActiveMarkets(cat.instruments);
        const instruments = scoped.length > 0 ? scoped : FALLBACK_INSTRUMENTS;
        setCatalog({
          ...cat,
          source: instruments === FALLBACK_INSTRUMENTS ? FALLBACK_CATALOG.source : cat.source,
          exchanges: [],
          instruments,
          total: instruments.length,
          staticCount: instruments.length,
          dynamicCount: 0,
          categories: activeCategoriesFrom(instruments),
        });
        setCatalogLoading(false);
      })
      .catch((e: Error) => {
        setCatalogError(e.message || 'Could not load the instrument catalogue');
        setCatalogLoading(false);
      });
  }, []);

  useEffect(() => {
    fetchCatalog(false);
  }, [fetchCatalog, reloadTick]);

  const refreshCatalog = useCallback(() => fetchCatalog(true), [fetchCatalog]);

  const setInstrument = useCallback(
    (sym: string, ex?: string | null) => {
      const nextSymbol = String(sym || '').toUpperCase().trim();
      if (!nextSymbol) return;
      setSelection((prev) => {
        const found = catalog.instruments.find((i) => i.symbol === nextSymbol);
        let nextExchange: string | null;
        if (ex !== undefined) {
          nextExchange = normalizeExchangeId(ex);
        } else {
          nextExchange =
            found && found.market === 'crypto' && Array.isArray(found.exchanges) && found.exchanges.length > 0
              ? found.primaryExchange || found.exchanges[0] || null
              : null;
        }
        if (prev.symbol === nextSymbol && prev.exchange === nextExchange) return prev;
        return { symbol: nextSymbol, exchange: nextExchange };
      });
    },
    [catalog]
  );

  const setSymbol = useCallback((s: string) => setInstrument(s), [setInstrument]);

  const setExchange = useCallback((ex: string | null) => {
    setSelection((prev) => {
      const next = normalizeExchangeId(ex);
      if (prev.exchange === next) return prev;
      return { ...prev, exchange: next };
    });
  }, []);

  useEffect(() => {
    if (!catalog.source.includes('live-discovery')) return;
    setSelection((prev) => {
      const found = catalog.instruments.find((i) => i.symbol === prev.symbol);
      if (!found) {
        const defSym = readLS<Settings>(LS_SETTINGS, DEFAULT_SETTINGS).defaultSymbol;
        const fallback =
          catalog.instruments.find((i) => i.symbol === defSym) ||
          catalog.instruments.find((i) => i.symbol === 'EUR/USD') ||
          catalog.instruments[0];
        if (!fallback) return prev;
        return {
          symbol: fallback.symbol,
          exchange:
            fallback.market === 'crypto' && fallback.exchanges?.length
              ? fallback.primaryExchange || fallback.exchanges[0] || null
              : null,
        };
      }
      const listedExchanges = Array.isArray(found.exchanges) ? found.exchanges : [];
      if (found.market === 'crypto' && listedExchanges.length > 0) {
        const valid = prev.exchange && listedExchanges.includes(prev.exchange);
        const nextEx = valid ? prev.exchange : found.primaryExchange || listedExchanges[0] || null;
        if (nextEx !== prev.exchange) return { ...prev, exchange: nextEx };
        return prev;
      }
      if (prev.exchange && !listedExchanges.includes(prev.exchange)) return { ...prev, exchange: null };
      return prev;
    });
  }, [catalog]);

  // Persist slices
  useEffect(() => {
    try {
      localStorage.setItem(LS_SELECTION, JSON.stringify(selection));
    } catch {
      /* storage unavailable */
    }
  }, [selection]);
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
    loadCandles(symbol, timeframe, 420, reloadTick > 0, exchange)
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
  }, [symbol, timeframe, reloadTick, exchange]);

  const reloadCandles = useCallback(() => setReloadTick((t) => t + 1), []);

  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  // Quotes for overview cards / watchlist. Dynamic crypto listings use the
  // selected exchange when the quote is for the active pair, otherwise the
  // instrument's primary exchange.
  const ensureQuotes = useCallback((symbols: string[]) => {
    const missing = symbols.filter((s) => !quotes[s]);
    if (missing.length === 0) return;
    for (const sym of missing) {
      const inst = catalogRef.current.instruments.find((i) => i.symbol === sym);
      const sel = selectionRef.current;
      const ex =
        inst && inst.market === 'crypto' && inst.exchanges?.length
          ? sel.symbol === sym && sel.exchange && inst.exchanges.includes(sel.exchange)
            ? sel.exchange
            : inst.primaryExchange || inst.exchanges[0] || null
          : null;
      fetchQuote(sym, ex)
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
      localStorage.removeItem(LS_SELECTION);
    } catch {
      /* ignore */
    }
    setSettings(DEFAULT_SETTINGS);
    setJournal([]);
    setAlerts([]);
    setSelection({ symbol: 'EUR/USD', exchange: null });
  }, []);

  const value = useMemo<AppState>(
    () => ({
      symbol,
      setSymbol,
      exchange,
      setExchange,
      setInstrument,
      pair,
      instrument,
      catalog,
      catalogLoading,
      catalogError,
      refreshCatalog,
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
      setSymbol,
      exchange,
      setExchange,
      setInstrument,
      pair,
      instrument,
      catalog,
      catalogLoading,
      catalogError,
      refreshCatalog,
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
