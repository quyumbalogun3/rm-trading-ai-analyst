// Simple home workflow: choose Forex or Crypto, select any instrument from the
// full dynamic catalogue (thousands of FX, metal and crypto listings), then tap
// a strategy card to open its analysis page with the selected pair's chart.

import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExchangeSelect, PairCard, SymbolSelect } from '../components/controls';
import StrategyPicker from '../components/StrategyPicker';
import OverallPairSignal from '../components/OverallPairSignal';
import { Card, DemoFlag } from '../components/ui';
import { useApp } from '../state/AppContext';

type MarketGroup = 'forex' | 'crypto';

const MARKET_COPY: Record<MarketGroup, { title: string; sub: string; intro: string; featuredIds: string[] }> = {
  forex: {
    title: 'All FX pairs & metals',
    sub: 'Major, minor, exotic currency pairs plus gold and silver',
    intro: 'All major currency pairs, minor pairs, exotics and metals',
    featuredIds: ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'USD/CAD', 'NZD/USD', 'USD/CHF', 'EUR/GBP', 'EUR/JPY', 'GBP/JPY', 'XAU/USD', 'XAG/USD'],
  },
  crypto: {
    title: 'Crypto & exchange listings',
    sub: 'Major coins, altcoins, small-caps and newly listed pairs',
    intro: 'BTC, ETH, SOL, altcoins and newly listed exchange pairs',
    featuredIds: ['BTC/USDT', 'ETH/USDT', 'SOL/USDT', 'XRP/USDT', 'BNB/USDT', 'ADA/USDT', 'DOGE/USDT', 'LINK/USDT', 'AVAX/USDT', 'DOT/USDT', 'LTC/USDT', 'BCH/USDT'],
  },
};

export default function Dashboard({ marketProp }: { marketProp?: MarketGroup }) {
  const { symbol, pair, setInstrument, exchange, quotes, ensureQuotes, status, catalog, catalogLoading, catalogError } = useApp();
  const navigate = useNavigate();

  const market: MarketGroup = marketProp ?? (pair.market === 'crypto' ? 'crypto' : 'forex');
  const copy = MARKET_COPY[market];

  const marketCount = useMemo(
    () => catalog.instruments.filter((i) => i.market === market).length,
    [catalog.instruments, market]
  );

  // Curated quick-pick cards, only when the instrument really exists in the
  // catalogue. The full picker above searches every supported instrument.
  const featured = useMemo(() => {
    const list = catalog.instruments;
    const wanted = copy.featuredIds
      .map((id) => list.find((i) => i.symbol === id))
      .filter((i): i is (typeof list)[number] => Boolean(i));
    const extra = list
      .filter((i) => i.market === market && !wanted.some((w) => w.symbol === i.symbol))
      .sort((a, b) => (a.rank ?? 999999) - (b.rank ?? 999999) || (b.vol24hUsd ?? 0) - (a.vol24hUsd ?? 0));
    return [...wanted, ...extra].slice(0, 12);
  }, [catalog.instruments, market, copy.featuredIds]);

  useEffect(() => {
    ensureQuotes(featured.map((p) => p.symbol));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market, catalog.instruments.length]);

  const chooseMarket = (m: MarketGroup) => {
    if (m !== market) {
      const first = catalog.instruments.find((i) => i.market === m && i.dataStatus !== 'unavailable');
      if (first) setInstrument(first.symbol, first.primaryExchange);
    }
    navigate(m === 'crypto' ? '/crypto' : '/forex');
  };

  const selectedInMarket = pair.market === market && featured.some((p) => p.symbol === symbol);
  const selectedIsListed = pair.market === market;

  return (
    <div className="stack">
      <section className="home-hero">
        <div>
          <div className="row small mute" style={{ marginBottom: 6 }}>
            <span className="eyebrow">RM TRADING AI ANALYST</span>
            <span>·</span>
            <span>{pair.symbol} selected</span>
            {exchange ? <span>· {exchange.toUpperCase()} listing</span> : null}
          </div>
          <h1 className="hero-title">Pick a market, an instrument and a strategy</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            Search {(catalog.total || marketCount).toLocaleString()}+ supported instruments and open a chart with the strategy's analysis and drawings.
          </p>
        </div>
        <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
      </section>

      <OverallPairSignal />

      <Card className="home-step" title={<><span className="step-num">1</span> Choose market</>} subtitle="Forex or Crypto — both use clearly labelled DEMO candles for now.">
        <div className="market-toggle" role="group" aria-label="Choose market">
          <button
            type="button"
            className={`market-btn ${market === 'forex' ? 'active' : ''}`}
            aria-pressed={market === 'forex'}
            onClick={() => chooseMarket('forex')}
          >
            <strong>Forex</strong>
            <span>{copy.intro}</span>
          </button>
          <button
            type="button"
            className={`market-btn ${market === 'crypto' ? 'active' : ''}`}
            aria-pressed={market === 'crypto'}
            onClick={() => chooseMarket('crypto')}
          >
            <strong>Crypto</strong>
            <span>{copy.intro}</span>
          </button>
        </div>
      </Card>

      <Card
        className="home-step"
        title={<><span className="step-num">2</span> Choose {market === 'crypto' ? 'crypto' : 'currency'} instrument</>}
        subtitle={`Search all ${marketCount.toLocaleString()} ${market === 'crypto' ? 'crypto' : 'Forex & metals'} instruments by name, symbol or pair — or tap a popular card below.`}
      >
        <div className="dashboard-picker-row">
          <SymbolSelect
            value={symbol}
            exchange={exchange}
            onChange={(s, ex) => setInstrument(s, ex)}
          />
          <ExchangeSelect />
        </div>

        <div className="picker-summary-line">
          <span>
            {catalogLoading
              ? 'Refreshing live exchange listings…'
              : `${catalog.total.toLocaleString()} instruments loaded · ${catalog.staticCount.toLocaleString()} built-in · ${catalog.dynamicCount.toLocaleString()} from exchanges`}
          </span>
          {catalogError ? <span className="warn small">{catalogError}</span> : null}
        </div>

        <div className="quick-pick-label">
          <span>Popular {market === 'crypto' ? 'crypto pairs' : 'FX pairs & metals'}</span>
          <span className="mute small">Tap “Select instrument” above for the full searchable list</span>
        </div>
        <div className="pair-grid">
          {featured.map((p) => (
            <PairCard
              key={p.symbol}
              info={{ symbol: p.symbol, name: p.name, group: p.category, digits: p.digits }}
              quote={
                quotes[p.symbol]?.source
                  ? { last: quotes[p.symbol].last, change: quotes[p.symbol].change, changePct: quotes[p.symbol].changePct, source: quotes[p.symbol].source }
                  : undefined
              }
              selected={selectedIsListed && symbol === p.symbol}
              onClick={() => setInstrument(p.symbol, p.primaryExchange)}
            />
          ))}
        </div>
        {selectedIsListed && !selectedInMarket && (
          <p className="mute small" style={{ marginTop: 8 }}>
            Selected instrument <strong>{symbol}</strong> is available in the full list — use “Select instrument” above to switch or adjust it.
          </p>
        )}
      </Card>

      <Card
        className="home-step"
        title={<><span className="step-num">3</span> Choose a strategy</>}
        subtitle="Tap any card to open its analysis page with the selected instrument's chart and drawings."
      >
        <StrategyPicker />
      </Card>
    </div>
  );
}
