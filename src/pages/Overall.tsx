// Dedicated Overall Pair Signal workflow: all 30 strategies on one pair and
// timeframe, with the final BUY / SELL / WAIT decision, every individual
// strategy result, supporting/conflicting evidence and LIVE/DEMO provenance.

import { Link } from 'react-router-dom';
import OverallPairSignal from '../components/OverallPairSignal';
import { ExchangeSelect, SymbolSelect, TimeframeSelector } from '../components/controls';
import { Card, DemoFlag } from '../components/ui';
import { useApp } from '../state/AppContext';

export default function Overall() {
  const {
    symbol,
    exchange,
    setInstrument,
    pair,
    timeframe,
    setTimeframe,
    candleSource,
    candleProvenance,
  } = useApp();
  const live = candleSource === 'LIVE' && candleProvenance?.isLive === true;
  const latest = candleProvenance?.latestCandleAt
    ? new Date(candleProvenance.latestCandleAt).toLocaleString()
    : 'unavailable';

  return (
    <div className="page stack" data-testid="overall-page">
      <div className="page-head">
        <div>
          <div className="row small mute" style={{ marginBottom: 6 }}>
            <Link to="/" className="crumb">← Dashboard</Link>
            <span>/</span>
            <span>All 30 strategies</span>
          </div>
          <h1 className="page-title">Overall Pair Signal</h1>
          <p className="page-sub">
            Analyse every registered strategy on {pair.symbol} · {timeframe}, then produce one final BUY, SELL or
            WAIT decision with the supporting and conflicting evidence.
          </p>
        </div>
        <div className="page-actions">
          <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
        </div>
      </div>

      <Card className="picker-bar" pad={false}>
        <div className="quick-controls">
          <div className="control-group">
            <span className="control-label">Pair</span>
            <SymbolSelect value={symbol} exchange={exchange} onChange={(s, ex) => setInstrument(s, ex)} label="" />
            <ExchangeSelect symbol={symbol} />
          </div>
          <div className="control-group">
            <span className="control-label">Timeframe</span>
            <TimeframeSelector value={timeframe} onChange={setTimeframe} />
          </div>
        </div>
      </Card>

      <div className="source-strip" data-testid="overall-page-source">
        <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
        <span>
          {pair.symbol} · {timeframe} · {live ? 'Validated LIVE candles' : 'DEMO candles'} · Latest candle {latest}
        </span>
      </div>

      <OverallPairSignal expandAll />
    </div>
  );
}
