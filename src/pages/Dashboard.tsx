// Simple three-market home workflow: select EUR/USD, GBP/USD or XAU/USD, then
// choose one of three clearly accessible analysis options:
//   SINGLE STRATEGY · COMBINE 5 STRATEGIES · OVERALL PAIR SIGNAL.

import { useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ACTIVE_MARKETS } from '../../shared/activeMarkets.js';
import { PairCard, SymbolSelect } from '../components/controls';
import StrategyPicker from '../components/StrategyPicker';
import { Card, DemoFlag } from '../components/ui';
import { useApp } from '../state/AppContext';

export default function Dashboard() {
  const {
    symbol,
    pair,
    setInstrument,
    quotes,
    ensureQuotes,
    status,
    candleSource,
    candleProvenance,
    timeframe,
  } = useApp();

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

  const live = candleSource === 'LIVE' && candleProvenance?.isLive === true;
  const latest = candleProvenance?.latestCandleAt
    ? new Date(candleProvenance.latestCandleAt).toLocaleString()
    : 'unavailable';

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
            Choose EUR/USD, GBP/USD or Gold, then run Single Strategy, Combine 5 Strategies or the
            Overall Pair Signal on the same validated candle dataset.
          </p>
        </div>
        <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
      </section>

      <Card
        className="home-step"
        title={<><span className="step-num">1</span> Choose market</>}
        subtitle="Only EUR/USD, GBP/USD and Gold (XAU/USD) are active. Tap a market to select it."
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
                onClick={() => setInstrument(market.symbol, null)}
              />
            );
          })}
        </div>
        <div className="source-strip" data-testid="dashboard-source">
          <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
          <span>
            {pair.symbol} · {timeframe} · {live ? 'Validated LIVE candles' : 'DEMO candles'} · Latest candle {latest}
          </span>
        </div>
        {!live && status?.notice ? <p className="demo-notice">{status.notice}</p> : null}
      </Card>

      <section className="analysis-step" data-testid="analysis-options" aria-label="Choose an analysis option">
        <div className="section-heading">
          <h2><span className="step-num">2</span> Choose an analysis option</h2>
          <p className="page-sub">
            All three options analyse {pair.symbol} on the {timeframe} timeframe and label their actual data source.
          </p>
        </div>
        <div className="analysis-options">
          <Link to="/strategies" className="analysis-option" data-testid="analysis-option-single">
            <span className="analysis-option-tag">OPTION 1 · 1 STRATEGY</span>
            <h3>SINGLE STRATEGY</h3>
            <p>
              Pick any one of the 30 strategies. See its independent BUY, SELL or WAIT decision, reason,
              confidence, supporting evidence and chart drawings.
            </p>
            <span className="analysis-option-cta">Choose 1 of 30 strategies →</span>
          </Link>
          <Link to="/combine" className="analysis-option" data-testid="analysis-option-combine">
            <span className="analysis-option-tag">OPTION 2 · 5 STRATEGIES</span>
            <h3>COMBINE 5 STRATEGIES</h3>
            <p>
              Select five different strategies and run the existing combination engine. See five individual
              results, the combined BUY, SELL or WAIT decision and why they agree or disagree.
            </p>
            <span className="analysis-option-cta">Choose 5 strategies →</span>
          </Link>
          <Link to="/overall" className="analysis-option" data-testid="analysis-option-overall">
            <span className="analysis-option-tag">OPTION 3 · ALL 30 STRATEGIES</span>
            <h3>OVERALL PAIR SIGNAL</h3>
            <p>
              Analyse all 30 strategies on this pair and timeframe. See every individual result, supporting
              and conflicting evidence, confidence and one final BUY, SELL or WAIT decision.
            </p>
            <span className="analysis-option-cta">Analyse all 30 strategies →</span>
          </Link>
        </div>
      </section>

      <Card
        className="home-step"
        title={<><span className="step-num">3</span> Single Strategy quick picker</>}
        subtitle={`Tap any of the 30 strategies to analyse ${pair.symbol} on ${timeframe}. The Single Strategy option above also opens the full catalogue.`}
      >
        <StrategyPicker />
        <div className="source-strip" data-testid="single-source-meta">
          <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
          <span>
            {pair.symbol} · {timeframe} · {live ? 'Validated LIVE candles' : 'DEMO candles'} · Latest candle {latest}
          </span>
        </div>
      </Card>
    </div>
  );
}
