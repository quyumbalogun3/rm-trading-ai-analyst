// Simple home workflow: choose Forex or Crypto, select a pair, then tap any
// strategy card to open its analysis page with the selected pair's chart and
// that strategy's own drawings. The heavier chart panels live on their own
// pages so the first screen stays uncluttered.

import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { PairCard } from '../components/controls';
import StrategyPicker from '../components/StrategyPicker';
import { Card, DemoFlag } from '../components/ui';
import { useApp } from '../state/AppContext';
import { getPairsByGroup } from '../../shared/pairs.js';

type MarketGroup = 'forex' | 'crypto';

const GROUP_FOR_MARKET: Record<MarketGroup, 'major' | 'crypto'> = {
  forex: 'major',
  crypto: 'crypto',
};

export default function Dashboard({ marketProp }: { marketProp?: MarketGroup }) {
  const { symbol, setSymbol, pair, quotes, ensureQuotes, status } = useApp();
  const navigate = useNavigate();

  const market: MarketGroup = marketProp ?? (pair.group === 'crypto' ? 'crypto' : 'forex');
  const groupPairs = useMemo(
    () => getPairsByGroup(GROUP_FOR_MARKET[market]) as { symbol: string; name: string; digits: number; group: string }[],
    [market]
  );

  useEffect(() => {
    ensureQuotes(groupPairs.map((p) => p.symbol));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market]);

  const chooseMarket = (m: MarketGroup) => {
    if (m !== market) {
      const first = (getPairsByGroup(GROUP_FOR_MARKET[m]) as { symbol: string }[])[0];
      if (first) setSymbol(first.symbol);
    }
    navigate(m === 'crypto' ? '/crypto' : '/forex');
  };

  const selectedInMarket = groupPairs.some((p) => p.symbol === symbol);

  return (
    <div className="stack">
      <section className="home-hero">
        <div>
          <div className="row small mute" style={{ marginBottom: 6 }}>
            <span className="eyebrow">RM TRADING AI ANALYST</span>
            <span>·</span>
            <span>{pair.symbol} selected</span>
          </div>
          <h1 className="hero-title">Pick a market, a pair and a strategy</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            The chart opens with the strategy's analysis and drawings — entry, stop loss, TP1–TP3 and the structures it detected.
          </p>
        </div>
        <DemoFlag isLive={status?.liveConnected} source={status?.mode} />
      </section>

      <Card className="home-step" title={<><span className="step-num">1</span> Choose market</>} subtitle="Forex or Crypto — both use clearly labelled DEMO candles for now.">
        <div className="market-toggle" role="group" aria-label="Choose market">
          <button
            type="button"
            className={`market-btn ${market === 'forex' ? 'active' : ''}`}
            aria-pressed={market === 'forex'}
            onClick={() => chooseMarket('forex')}
          >
            <strong>Forex</strong>
            <span>Major currency pairs</span>
          </button>
          <button
            type="button"
            className={`market-btn ${market === 'crypto' ? 'active' : ''}`}
            aria-pressed={market === 'crypto'}
            onClick={() => chooseMarket('crypto')}
          >
            <strong>Crypto</strong>
            <span>BTC, ETH, SOL and more</span>
          </button>
        </div>
      </Card>

      <Card
        className="home-step"
        title={<><span className="step-num">2</span> Choose {market === 'crypto' ? 'crypto' : 'currency'} pair</>}
        subtitle="Tap a pair — it stays selected for every strategy you open."
      >
        <div className="pair-grid">
          {groupPairs.map((p) => (
            <PairCard
              key={p.symbol}
              info={p}
              quote={quotes[p.symbol]?.source ? { last: quotes[p.symbol].last, change: quotes[p.symbol].change, changePct: quotes[p.symbol].changePct, source: quotes[p.symbol].source } : undefined}
              selected={selectedInMarket && symbol === p.symbol}
              onClick={() => setSymbol(p.symbol)}
            />
          ))}
        </div>
        {!selectedInMarket && (
          <p className="mute small" style={{ marginTop: 8 }}>
            Selected pair {symbol} is in the other market — tap one of the pairs above to match.
          </p>
        )}
      </Card>

      <Card
        className="home-step"
        title={<><span className="step-num">3</span> Choose a strategy</>}
        subtitle="Tap any card to open its analysis page with the selected pair's chart and drawings."
      >
        <StrategyPicker />
      </Card>
    </div>
  );
}
