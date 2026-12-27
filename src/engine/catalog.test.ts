// Regression tests for the expanded searchable instrument catalogue.
// Covers built-in FX/metals/crypto coverage, unrestricted search/filtering and
// the pure server-side merge of discovered exchange listings.

import { describe, expect, it } from 'vitest';
import { CATALOG_CATEGORIES, EXCHANGES, staticInstruments } from '../../shared/pairs.js';
import { filterInstruments } from '../../shared/instrumentFilter.js';
import { buildCatalog, pickListing, resolveExchangeForInstrument } from '../../server/instruments.js';

type Inst = { symbol: string; name: string; market: string; category: string; [k: string]: unknown };
type CatalogMergeInput = {
  staticList?: Inst[];
  krakenListings?: Array<Record<string, unknown>>;
  okxListings?: Array<Record<string, unknown>>;
  coingecko?: Array<Record<string, unknown>>;
};
type CatalogMergeResult = { instruments: Inst[]; dynamicCount: number; total: number };
// buildCatalog lives in an untyped JS module whose default [] parameters infer as
// never[]; this wrapper gives the tests the real options/result contract.
const mergeCatalog = buildCatalog as unknown as (input: CatalogMergeInput) => CatalogMergeResult;

const staticList = (): Inst[] => staticInstruments() as Inst[];

describe('built-in instrument catalogue coverage', () => {
  it('includes majors, minors, exotics, metals and every crypto tier without duplicates', () => {
    const list = staticList();
    const symbols = list.map((i) => i.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);

    const counts: Record<string, number> = {};
    for (const i of list) counts[i.category] = (counts[i.category] || 0) + 1;

    for (const id of ['major', 'minor', 'exotic', 'metal']) expect(counts[id], id).toBeGreaterThan(0);
    for (const id of ['crypto-major', 'crypto-altcoin', 'crypto-smallcap']) expect(counts[id], id).toBeGreaterThan(0);

    // Not just the previous popular list: full FX + metals + crypto breadth.
    for (const sym of ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD', 'NZD/USD', 'XAU/USD', 'XAG/USD']) {
      expect(symbols).toContain(sym);
    }
    expect(counts.major).toBeGreaterThanOrEqual(6);
    expect(counts.minor).toBeGreaterThanOrEqual(15);
    expect(counts.exotic).toBeGreaterThanOrEqual(30);
    expect(list.length).toBeGreaterThan(100);

    const categoryIds = CATALOG_CATEGORIES.map((c) => c.id);
    for (const countId of Object.keys(counts)) expect(categoryIds).toContain(countId);
    expect(EXCHANGES.map((e) => e.id)).toEqual(expect.arrayContaining(['kraken', 'okx']));
  });
});

describe('instrument search and filters (no hard result cap)', () => {
  it('searches by coin name, symbol and trading pair', () => {
    const list = staticList();
    const byName = filterInstruments(list, { q: 'Solana' }) as Inst[];
    expect(byName[0].symbol).toBe('SOL/USD');
    expect(byName.every((i) => i.market === 'crypto')).toBe(true);

    const bySymbol = filterInstruments(list, { q: 'XAU' }) as Inst[];
    expect(bySymbol.some((i) => i.symbol === 'XAU/USD')).toBe(true);

    const byPair = filterInstruments(list, { q: 'eur/usd' }) as Inst[];
    expect(byPair[0].symbol).toBe('EUR/USD');

    const spaced = filterInstruments(list, { q: 'bit coin' }) as Inst[];
    expect(spaced.some((i) => i.symbol === 'BTC/USD')).toBe(true);
  });

  it('returns the full catalogue for an empty query instead of truncating to popular pairs', () => {
    const list = staticList();
    const all = filterInstruments(list, {}) as Inst[];
    expect(all.length).toBe(list.length);
    expect(all.length).toBeGreaterThan(150);
  });

  it('filters by market, category, exchange, liquidity and data status', () => {
    const list = staticList();
    const crypto = filterInstruments(list, { market: 'crypto' }) as Inst[];
    expect(crypto.length).toBeGreaterThan(0);
    expect(crypto.every((i) => i.market === 'crypto')).toBe(true);

    const alt = filterInstruments(list, { market: 'crypto', category: 'crypto-altcoin' }) as Inst[];
    expect(alt.length).toBeGreaterThan(0);
    expect(alt.every((i) => i.category === 'crypto-altcoin')).toBe(true);

    const metals = filterInstruments(list, { category: 'metal', sort: 'symbol' }) as Inst[];
    expect(metals.map((i) => i.symbol)).toEqual(expect.arrayContaining(['XAU/USD', 'XAG/USD']));

    const demo = filterInstruments(list, { data: 'demo', liquidity: 'high' }) as Inst[];
    expect(demo.length).toBeGreaterThan(0);
    expect(demo.every((i) => i.dataStatus === 'demo-analysis' && i.liquidity === 'high')).toBe(true);

    // Built-in instruments are labelled with the builtin exchange filter.
    const builtin = filterInstruments(list, { exchange: 'builtin' }) as Inst[];
    expect(builtin.length).toBe(list.length);
    expect((filterInstruments(list, { exchange: 'kraken' }) as Inst[]).length).toBe(0);
  });

  it('handles discovered listings, exchange filters and rows with no usable price', () => {
    const synthetic = [
      {
        symbol: 'NEWCOIN/UDST',
        name: 'New Coin / Tether',
        base: 'NEWCOIN',
        quote: 'UDST',
        market: 'crypto',
        category: 'crypto-new',
        exchanges: ['kraken', 'okx'],
        dataStatus: 'unavailable',
        liquidity: 'unknown',
      },
      {
        symbol: 'SOL/USDT',
        name: 'Solana / Tether',
        base: 'SOL',
        quote: 'USDT',
        market: 'crypto',
        category: 'crypto-major',
        exchanges: ['okx'],
        dataStatus: 'demo-analysis',
        liquidity: 'high',
      },
    ];
    expect((filterInstruments(synthetic, { exchange: 'kraken' }) as Inst[]).map((i) => i.symbol)).toEqual(['NEWCOIN/UDST']);
    expect((filterInstruments(synthetic, { exchange: 'okx' }) as Inst[]).map((i) => i.symbol)).toEqual(['NEWCOIN/UDST', 'SOL/USDT']);
    expect((filterInstruments(synthetic, { exchange: 'builtin' }) as Inst[]).length).toBe(0);
    expect((filterInstruments(synthetic, { data: 'unavailable' }) as Inst[]).map((i) => i.symbol)).toEqual(['NEWCOIN/UDST']);
    expect((filterInstruments(synthetic, { data: 'exchange' }) as Inst[]).length).toBe(2);
    expect((filterInstruments(synthetic, { q: 'newcoin' }) as Inst[])[0].symbol).toBe('NEWCOIN/UDST');
  });
});

describe('server catalogue merge from exchange discoveries', () => {
  const kraken = [
    {
      exchange: 'kraken',
      marketSymbol: 'SOL/USD',
      symbol: 'SOL/USD',
      base: 'SOL',
      quote: 'USD',
      rawQuote: 'USD',
      price: 142.5,
      vol24hUsd: 250_000_000,
      listedAt: null,
    },
    {
      exchange: 'kraken',
      marketSymbol: 'ONLYKRAKEN/USD',
      symbol: 'ONLYKRAKEN/USD',
      base: 'ONLYKRAKEN',
      quote: 'USD',
      rawQuote: 'USD',
      price: null,
      vol24hUsd: null,
      listedAt: null,
    },
  ];
  const okx = [
    {
      exchange: 'okx',
      marketSymbol: 'SOL-USDT',
      symbol: 'SOL/USDT',
      base: 'SOL',
      quote: 'USDT',
      rawQuote: 'USDT',
      price: 142.1,
      vol24hUsd: 90_000_000,
      listedAt: '2026-11-01T00:00:00Z',
    },
  ];
  const coingecko = [
    { id: 'solana', symbol: 'SOL', name: 'Solana', price: 142.4, vol: 3_000_000_000, rank: 5 },
    { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', price: 95000, vol: 40_000_000_000, rank: 1 },
  ];

  it('merges live listings onto built-in coins and adds coins only at real providers', () => {
    const cat = mergeCatalog({ staticList: staticList(), krakenListings: kraken, okxListings: okx, coingecko });
    const bySymbol = new Map(cat.instruments.map((i) => [i.symbol, i]));

    const solUsd = bySymbol.get('SOL/USD');
    expect(solUsd).toBeTruthy();
    expect(solUsd!.exchanges).toEqual(expect.arrayContaining(['kraken']));
    expect(solUsd!.referenceSource).toBe('kraken-snapshot');
    expect(solUsd!.dataStatus).toBe('demo-analysis');
    expect((solUsd!.exchangeListings as { exchange: string }[]).some((l) => l.exchange === 'kraken')).toBe(true);

    const solUsdt = bySymbol.get('SOL/USDT');
    expect(solUsdt).toBeTruthy();
    expect(solUsdt!.exchanges).toEqual(['okx']);

    const only = bySymbol.get('ONLYKRAKEN/USD');
    expect(only).toBeTruthy();
    expect(only!.dataStatus).toBe('unavailable');
    expect(only!.exchanges).toEqual(['kraken']);

    // Built-in FX rows are untouched by crypto exchange listings.
    const eurusd = bySymbol.get('EUR/USD')!;
    expect(eurusd.market).toBe('forex');
    expect(eurusd.exchanges).toEqual([]);
    expect(cat.dynamicCount).toBe(2);
    expect(cat.total).toBe(staticList().length + 2); // SOL/USDT + ONLYKRAKEN/USD are new rows
  });

  it('selects the preferred USD listing when an exchange has multiple quotes', () => {
    const cat = mergeCatalog({
      staticList: [],
      okxListings: [
        ...okx,
        {
          exchange: 'okx',
          marketSymbol: 'SOL-USD',
          symbol: 'SOL/USD',
          base: 'SOL',
          quote: 'USD',
          rawQuote: 'USD',
          price: 142.5,
          vol24hUsd: 10_000_000,
          listedAt: null,
        },
      ],
    });
    const sol = cat.instruments.find((i) => i.symbol === 'SOL/USD')!;
    const best = pickListing(sol, 'okx') as { marketSymbol: string };
    expect(best.marketSymbol).toBe('SOL-USD');
  });

  it('resolves exchange ids case-insensitively and returns the canonical catalogue id', () => {
    const inst = {
      market: 'crypto',
      exchanges: ['kraken', 'okx'],
      primaryExchange: 'kraken',
      exchangeListings: [
        { exchange: 'okx', marketSymbol: 'SOL-USD', rawQuote: 'USD' },
        { exchange: 'kraken', marketSymbol: 'SOLUSD', rawQuote: 'USD' },
      ],
    };
    expect(resolveExchangeForInstrument(inst, 'OKX')).toMatchObject({ exchange: 'okx', valid: true });
    expect(resolveExchangeForInstrument(inst, 'okx')).toMatchObject({ exchange: 'okx', valid: true });
    expect(resolveExchangeForInstrument(inst, '')).toMatchObject({ exchange: 'kraken', valid: true });
    expect(resolveExchangeForInstrument(inst, 'binance')).toMatchObject({
      exchange: null,
      valid: false,
      available: ['kraken', 'okx'],
    });
    expect(resolveExchangeForInstrument({ market: 'forex', exchanges: [] }, 'OKX')).toEqual({
      exchange: null,
      valid: true,
      available: [],
    });
    expect(pickListing(inst, 'OKX')).toMatchObject({ exchange: 'okx' });
  });
});
