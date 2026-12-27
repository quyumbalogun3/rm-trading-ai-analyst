// Searchable instrument picker. Uses the dynamic catalogue loaded from
// /api/instruments (built-in FX / metals / crypto + live exchange discovery).
// No hard result cap: every matching instrument is reachable through search,
// category, exchange, liquidity and data filters, with lightweight
// virtualisation so thousands of rows render smoothly on phones.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../state/AppContext';
import type { InstrumentRecord } from '../api/client';
// @ts-expect-error shared JS module without TS declarations
import { filterInstruments } from '../../shared/instrumentFilter.js';

const ROW_H = 84;
const OVERSCAN = 5;

const MARKET_TABS: { id: string; label: string }[] = [
  { id: 'all', label: 'All markets' },
  { id: 'forex', label: 'Forex & Metals' },
  { id: 'crypto', label: 'Crypto' },
];

const LIQUIDITY_OPTIONS = [
  { id: 'all', label: 'Any liquidity' },
  { id: 'high', label: 'High liquidity' },
  { id: 'medium', label: 'Medium liquidity' },
  { id: 'low', label: 'Low liquidity' },
  { id: 'unknown', label: 'Unknown liquidity' },
];

const DATA_OPTIONS = [
  { id: 'all', label: 'Any data status' },
  { id: 'demo', label: 'DEMO analysis available' },
  { id: 'exchange', label: 'Listed on an exchange' },
  { id: 'unavailable', label: 'Unavailable data' },
];

const SORT_OPTIONS = [
  { id: 'relevance', label: 'Best match' },
  { id: 'rank', label: 'Market rank' },
  { id: 'volume', label: '24h volume' },
  { id: 'name', label: 'Name A–Z' },
  { id: 'symbol', label: 'Symbol A–Z' },
];

function exchangeName(id: string): string {
  if (id === 'kraken') return 'Kraken';
  if (id === 'okx') return 'OKX';
  return id.charAt(0).toUpperCase() + id.slice(1);
}

function compactVolume(v: number | null | undefined): string {
  if (!Number.isFinite(Number(v)) || Number(v) <= 0) return '';
  const n = Number(v);
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n.toFixed(0)}`;
}

function liquidityLabel(inst: InstrumentRecord): string {
  if (inst.liquidity === 'unknown') return 'Liquidity unknown';
  return `${inst.liquidity.charAt(0).toUpperCase()}${inst.liquidity.slice(1)} liquidity`;
}

function sourceLabel(inst: InstrumentRecord): string {
  switch (inst.referenceSource) {
    case 'static-reference':
      return 'Built-in reference price (DEMO)';
    case 'demo-reference':
      return 'Static DEMO reference';
    case 'coingecko-snapshot':
      return 'CoinGecko snapshot (DEMO analysis)';
    default:
      if (inst.referenceSource?.endsWith('-snapshot')) return `${exchangeName(inst.referenceSource.split('-')[0])} snapshot (DEMO analysis)`;
      return 'No reference price';
  }
}

export default function InstrumentPicker({
  value,
  exchange,
  onChange,
  label = 'Currency pair',
  compact = false,
}: {
  value: string;
  exchange?: string | null;
  onChange: (symbol: string, exchange?: string | null) => void;
  label?: string;
  compact?: boolean;
}) {
  const { catalog, catalogLoading, catalogError, refreshCatalog, instrument } = useApp();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [market, setMarket] = useState('all');
  const [category, setCategory] = useState('all');
  const [exchangeFilter, setExchangeFilter] = useState('all');
  const [liquidity, setLiquidity] = useState('all');
  const [data, setData] = useState('all');
  const [sort, setSort] = useState('relevance');
  const [scrollTop, setScrollTop] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Reset transient filters each time the sheet opens.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setMarket('all');
    setCategory('all');
    setExchangeFilter('all');
    setLiquidity('all');
    setData('all');
    setSort('relevance');
    setScrollTop(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [open]);

  // Escape closes the sheet; lock background scroll while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  const selectedExchange = exchange ?? instrument?.primaryExchange ?? null;

  const categories = useMemo(() => {
    const cats = catalog.categories || [];
    return market === 'all' ? cats : cats.filter((c) => c.market === market);
  }, [catalog.categories, market]);

  // Changing market invalidates a category from the other market.
  useEffect(() => {
    if (category === 'all') return;
    if (!categories.some((c) => c.id === category)) setCategory('all');
  }, [categories, category]);

  const results = useMemo(
    () =>
      filterInstruments(catalog.instruments, {
        q: query,
        market,
        category,
        exchange: exchangeFilter,
        liquidity,
        data,
        sort,
      }) as InstrumentRecord[],
    [catalog.instruments, query, market, category, exchangeFilter, liquidity, data, sort]
  );

  const onScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  const virtualise = results.length > 80;
  const viewHeight = 430;
  const start = virtualise ? Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN) : 0;
  const end = virtualise ? Math.min(results.length, Math.ceil((scrollTop + viewHeight) / ROW_H) + OVERSCAN) : results.length;
  const visible = results.slice(start, end);

  const pick = (inst: InstrumentRecord, ex?: string | null) => {
    const chosenExchange =
      ex !== undefined
        ? ex
        : inst.market === 'crypto' && inst.exchanges?.length
          ? selectedExchange && inst.exchanges.includes(selectedExchange)
            ? selectedExchange
            : inst.primaryExchange || inst.exchanges[0] || null
          : null;
    onChange(inst.symbol, chosenExchange);
    setOpen(false);
  };

  const isSelected = (inst: InstrumentRecord, ex?: string | null) =>
    inst.symbol === value && (ex ? ex === selectedExchange : !selectedExchange || inst.exchanges?.includes(selectedExchange) !== false);

  const demoCount = catalog.instruments.filter((i) => i.dataStatus === 'demo-analysis').length;
  const unavailableCount = catalog.instruments.filter((i) => i.dataStatus === 'unavailable').length;

  const trigger = instrument?.symbol === value ? instrument : null;
  const triggerStatus = trigger?.dataStatus ?? 'loading';

  return (
    <div className={`ip-field ${compact ? 'ip-compact' : ''}`}>
      {label ? <span className="field-label">{label}</span> : null}
      <button
        type="button"
        className="ip-trigger"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label ? `${label}: ${value}. Open instrument picker` : `Instrument: ${value}. Open instrument picker`}
      >
        <span className="ip-trigger-main">
          <strong>{value}</strong>
          <span className="ip-trigger-name">{trigger?.name || 'Instrument'}</span>
        </span>
        <span className="ip-trigger-tags">
          {selectedExchange && triggerStatus !== 'unavailable' ? <em className="ip-tag ip-tag-ex">{exchangeName(selectedExchange)}</em> : null}
          {triggerStatus === 'unavailable' ? <em className="ip-tag ip-tag-warn">No data</em> : <em className="ip-tag ip-tag-demo">DEMO</em>}
          <span className="ip-caret" aria-hidden>
            ▾
          </span>
        </span>
      </button>

      {open && (
        <div className="ip-overlay" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="ip-sheet" role="dialog" aria-modal="true" aria-label="Select instrument">
            <div className="ip-head">
              <div>
                <h2 className="ip-title">Select instrument</h2>
                <p className="ip-sub">
                  {catalogLoading
                    ? 'Loading instruments and exchange listings…'
                    : `${catalog.total.toLocaleString()} instruments · ${catalog.staticCount.toLocaleString()} built-in · ${catalog.dynamicCount.toLocaleString()} discovered from exchanges`}
                </p>
              </div>
              <button type="button" className="ip-close" onClick={() => setOpen(false)} aria-label="Close instrument picker">
                ✕
              </button>
            </div>

            <div className="ip-source-strip">
              <span className={`ip-status-dot ${catalog.source.includes('live-discovery') ? 'ok' : 'fallback'}`} />
              <span>
                {catalog.source.includes('live-discovery')
                  ? 'Live exchange listing discovery active (Kraken, OKX) + built-in FX & metals catalogue. Trading data is still DEMO — no live prices are shown.'
                  : 'Showing the built-in instrument catalogue while exchange discovery is unavailable. Trading data is DEMO.'}
              </span>
              <button type="button" className="ip-refresh" onClick={refreshCatalog} disabled={catalogLoading}>
                {catalogLoading ? 'Refreshing…' : 'Refresh list'}
              </button>
            </div>

            <div className="ip-search-wrap">
              <span aria-hidden>⌕</span>
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setScrollTop(0);
                  if (listRef.current) listRef.current.scrollTop = 0;
                }}
                placeholder="Search coin name, symbol or pair (e.g. Solana, BTC, XAU/USD, USD/JPY)"
                aria-label="Search instruments by coin name, symbol or pair"
                autoComplete="off"
              />
              {query ? (
                <button type="button" className="ip-clear" onClick={() => setQuery('')} aria-label="Clear search">
                  ✕
                </button>
              ) : null}
            </div>

            {catalogError ? (
              <div className="ip-error">
                Live catalogue request failed: {catalogError}. Showing built-in instruments.
                <button type="button" className="ip-refresh" onClick={refreshCatalog}>
                  Retry
                </button>
              </div>
            ) : null}

            <div className="ip-market-tabs" role="tablist" aria-label="Market">
              {MARKET_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={market === t.id}
                  className={`ip-market-tab ${market === t.id ? 'active' : ''}`}
                  onClick={() => {
                    setMarket(t.id);
                    setScrollTop(0);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="ip-cats" role="group" aria-label="Instrument categories">
              <button
                type="button"
                className={`ip-cat ${category === 'all' ? 'active' : ''}`}
                aria-pressed={category === 'all'}
                onClick={() => setCategory('all')}
              >
                All categories
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`ip-cat ${category === c.id ? 'active' : ''}`}
                  aria-pressed={category === c.id}
                  onClick={() => setCategory(category === c.id ? 'all' : c.id)}
                >
                  {c.label} <span>{c.count.toLocaleString()}</span>
                </button>
              ))}
            </div>

            <div className="ip-filters">
              <label>
                <span>Exchange</span>
                <select value={exchangeFilter} onChange={(e) => setExchangeFilter(e.target.value)} aria-label="Filter by exchange">
                  <option value="all">All sources</option>
                  {catalog.exchanges.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      {ex.name} {ex.connected ? `(${ex.instruments || ex.listings || 0})` : '(offline)'}
                    </option>
                  ))}
                  <option value="builtin">Built-in only (FX / metals / crypto reference)</option>
                </select>
              </label>
              <label>
                <span>Liquidity</span>
                <select value={liquidity} onChange={(e) => setLiquidity(e.target.value)} aria-label="Filter by liquidity">
                  {LIQUIDITY_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Data</span>
                <select value={data} onChange={(e) => setData(e.target.value)} aria-label="Filter by data availability">
                  {DATA_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Sort</span>
                <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort instruments">
                  {SORT_OPTIONS.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="ip-result-bar">
              <span>
                <strong>{results.length.toLocaleString()}</strong> of {catalog.instruments.length.toLocaleString()} instruments
                {query ? ` matching “${query.trim()}”` : ''}
              </span>
              <span className="ip-legend">
                <em className="ip-tag ip-tag-demo">DEMO</em> analysis only · <em className="ip-tag ip-tag-warn">No data</em> unavailable
              </span>
            </div>

            {catalogLoading && catalog.instruments.length === 0 ? (
              <div className="ip-empty">Loading instruments…</div>
            ) : results.length === 0 ? (
              <div className="ip-empty">
                No instruments match your search and filters.
                <button
                  type="button"
                  className="ip-refresh"
                  onClick={() => {
                    setQuery('');
                    setMarket('all');
                    setCategory('all');
                    setExchangeFilter('all');
                    setLiquidity('all');
                    setData('all');
                    setSort('relevance');
                  }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <div className="ip-list" ref={listRef} onScroll={onScroll} role="listbox" aria-label="Instruments">
                {virtualise ? (
                  <div style={{ height: results.length * ROW_H, position: 'relative' }}>
                    {visible.map((inst, i) => (
                      <InstrumentRow
                        key={`${inst.symbol}-${start + i}`}
                        inst={inst}
                        index={start + i}
                        selected={isSelected(inst)}
                        selectedExchange={selectedExchange}
                        onPick={pick}
                        virtual
                      />
                    ))}
                  </div>
                ) : (
                  visible.map((inst, i) => (
                    <InstrumentRow
                      key={inst.symbol}
                      inst={inst}
                      index={i}
                      selected={isSelected(inst)}
                      selectedExchange={selectedExchange}
                      onPick={pick}
                    />
                  ))
                )}
              </div>
            )}

            <div className="ip-foot">
              <span>
                {catalog.exchanges
                  .map((ex) => `${ex.name}: ${ex.connected ? `${ex.instruments || ex.listings || 0} listings` : 'offline'}`)
                  .join(' · ')}
              </span>
              <span>
                DEMO-ready {demoCount.toLocaleString()} · unavailable {unavailableCount.toLocaleString()}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function InstrumentRow({
  inst,
  index,
  selected,
  selectedExchange,
  onPick,
  virtual = false,
}: {
  inst: InstrumentRecord;
  index: number;
  selected: boolean;
  selectedExchange: string | null;
  onPick: (inst: InstrumentRecord, ex?: string | null) => void;
  virtual?: boolean;
}) {
  const unavailable = inst.dataStatus === 'unavailable';
  const exchanges = Array.isArray(inst.exchanges) ? inst.exchanges : [];
  const activeEx =
    inst.market === 'crypto' && exchanges.length > 0
      ? selected && selectedExchange && exchanges.includes(selectedExchange)
        ? selectedExchange
        : inst.primaryExchange || exchanges[0]
      : null;
  const vol = compactVolume(inst.vol24hUsd);
  return (
    <div
      className={`ip-row ${selected ? 'selected' : ''} ${unavailable ? 'unavailable' : ''}`}
      role="option"
      aria-selected={selected}
      style={
        virtual
          ? { position: 'absolute', top: index * ROW_H, left: 0, right: 0, height: ROW_H - 6 }
          : { height: ROW_H - 6 }
      }
    >
      <button type="button" className="ip-row-main" onClick={() => onPick(inst, activeEx ?? undefined)}>
        <span className="ip-row-top">
          <strong>{inst.symbol}</strong>
          <em className={`ip-tag ${unavailable ? 'ip-tag-warn' : 'ip-tag-demo'}`}>{unavailable ? 'No data' : 'DEMO'}</em>
          {inst.rank ? <span className="ip-rank">#{inst.rank}</span> : null}
        </span>
        <span className="ip-row-name">{inst.name}</span>
        <span className="ip-row-meta">
          <span>{inst.category}</span>
          <span className={inst.liquidity === 'low' || inst.liquidity === 'unknown' ? 'warn' : ''}>{liquidityLabel(inst)}</span>
          {vol ? <span>{vol} 24h</span> : null}
          <span>{sourceLabel(inst)}</span>
        </span>
        {inst.dataWarning ? <span className="ip-row-warning">{inst.dataWarning}</span> : null}
      </button>
      {exchanges.length > 0 ? (
        <div className="ip-row-exchanges" role="group" aria-label={`Exchange for ${inst.symbol}`}>
          {exchanges.map((ex) => (
            <button
              key={ex}
              type="button"
              className={`ip-ex-btn ${activeEx === ex ? 'active' : ''}`}
              onClick={() => onPick(inst, ex)}
              aria-label={`Select ${inst.symbol} on ${exchangeName(ex)}`}
            >
              {exchangeName(ex)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
