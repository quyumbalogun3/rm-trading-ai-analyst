// Simple three-market home workflow: select EUR/USD, GBP/USD or XAU/USD, then
// open any strategy with the selected market's chart and drawings.

import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { ACTIVE_MARKETS } from '../../shared/activeMarkets.js';
import { PairCard, SymbolSelect } from '../components/controls';
import StrategyPicker from '../components/StrategyPicker';
import OverallPairSignal from '../components/OverallPairSignal';
import { Card, DemoFlag } from '../components/ui';
import { useApp } from '../state/AppContext';

export default function Dashboard() {
  const { symbol, pair, setInstrument, quotes, ensureQuotes, status, candleSource } = useApp();
  const navigate = useNavigate();

  const active = useMemo(
    () =>
      ACTIVE_MARKETS.map((m) => ({
        market: m,
        instrument: { symbol: m.symbol, name: m.name, group: m.category, digits: m.symbol === 'XAU/USD' ? 2 : 5 },
      })),
    []
  );

  useEffect(() => {
    ensureQuotes(ACTIVE_MARKETS.map((m) => m.symbol));
  }, [ensureQuotes]);

  const live = candleSource === 'LIVE';
  const choose = (next: string) => {
    setInstrument(next, null);
    navigate('/strategies');
  };

  return (
    <div className="stack">
      <section className="home-hero">
        <div>
          <div className="row small mute" style={{ marginBottom: 6 }}>
            <span className="eyebrow">RM TRADING AI ANALYST</span>
            <span>·</span>
            <span>{pair.symbol} selected</span>
          </div>
          <h1 className="hero-title">Three focused markets. One clear trading plan.</h1>
          <p className="page-sub" style={{ marginBottom: 0 }}>
            Analyse EUR/USD, GBP/USD and XAU/USD with all 30 strategies, Overall Pair Signal and Combine 5.
            {live ? ' Candles are validated LIVE Twelve Data data.' : ' Candles are clearly labelled DEMO until live Twelve Data data is verified.'}
          </p>
        </div>
        <DemoFlag isLive={live} source={status?.mode} />
      </section>

      <OverallPairSignal />

      <Card
        className="home-step"
        title={<><span className="step-num">1</span> Choose market</>}
        subtitle="Only EUR/USD, GBP/USD and Gold (XAU/USD) are active."
      >
        <div className="dashboard-picker-row">
          <SymbolSelect value={symbol} onChange={(s) => setInstrument(s, null)} label="Select trading market" />
        </div>
        <div className="pair-grid">
          {active.map(({ market, instrument }) => {
            const q = quotes[market.symbol];
            return (
              <PairCard
                key={market.symbol}
                info={instrument}
                quote={
                  q?.source
                    ? { last: q.last, change: q.change, changePct: q.changePct, source: q.source }
                    : undefined
                }
                selected={symbol === market.symbol}
                onClick={() => choose(market.symbol)}
              />
            );
          })}
        </div>
        {!live && status?.notice ? <p className="demo-notice">{status.notice}</p> : null}
      </Card>

      <Card
        className="home-step"
        title={<><span className="step-num">2</span> Choose a strategy</>}
        subtitle="Tap any card to open its analysis page with the selected market's chart and drawings."
      >
        <StrategyPicker />
      </Card>
    </div>
  );
}
