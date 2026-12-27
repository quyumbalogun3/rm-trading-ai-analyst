// "Combine 5 Strategies" page.
// Simple workflow: choose pair + timeframe, pick five different strategies,
// press "Analyse 5 Strategies" and see all five analysed on one interactive
// chart with individually coloured, tagged drawings, one result per strategy
// and a single combined BUY / SELL / WAIT verdict with explanations.

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import CandleChart, { type ChartLevelSet } from '../components/CandleChart';
import CombineStrategyPicker from '../components/CombineStrategyPicker';
import { DrawingControls, DrawingDetails } from '../components/DrawingControls';
import OverallPairSignal from '../components/OverallPairSignal';
import { useOverallPairSignal } from '../hooks/useOverallPairSignal';
import { buildTradeDecision } from '../engine/tradeDecision';
import { ExchangeSelect, TimeframeSelector, SymbolSelect } from '../components/controls';
import { ActionBadge, Card, DemoFlag, ErrorBox, Spinner } from '../components/ui';
import {
  analyzeFiveStrategies,
  filterCombinedChartData,
  STRATEGY_COLORS,
  STRATEGY_TAGS,
  type CombinedItem,
  type CombinedResult,
} from '../engine/combine';
import { STRATEGIES, getStrategyById } from '../engine/strategies/registry';
import { allDrawingsVisible, type DrawingVisibility } from '../engine/annotations';
import { useApp } from '../state/AppContext';

const FIRST_FIVE = STRATEGIES.slice(0, 5).map((s) => s.id);

function fmt(v: number | null | undefined, digits: number): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '—';
}

function LevelRow({ label, value, digits }: { label: string; value: number | null | undefined; digits: number }) {
  return (
    <div className="combo-level">
      <span>{label}</span>
      <strong>{fmt(value, digits)}</strong>
    </div>
  );
}

function IndividualCard({ item, digits }: { item: CombinedItem; digits: number }) {
  const setup = item.run?.setup;
  const lv = item.annotations?.levels;
  return (
    <article className="combo-card" data-testid={`combo-${item.tag.toLowerCase()}`} style={{ borderTopColor: item.color }}>
      <header className="combo-card-head">
        <span className="combine-tag" style={{ background: item.color }}>{item.tag}</span>
        <div className="combo-card-title">
          <strong>#{item.strategy.number} {item.strategy.name}</strong>
          <span>{item.strategy.category}</span>
        </div>
        <ActionBadge action={item.vote} size="sm" />
      </header>

      {item.error || !setup ? (
        <p className="error-text">{item.error ?? 'Analysis unavailable for this strategy.'}</p>
      ) : (
        <>
          <p className="combo-condition">{setup.condition}</p>
          <div className="combo-levels">
            <LevelRow label="Entry" value={setup.entry} digits={digits} />
            <LevelRow label="Stop Loss" value={setup.stopLoss} digits={digits} />
            <LevelRow label="TP1" value={lv?.tp1} digits={digits} />
            <LevelRow label="TP2" value={lv?.tp2} digits={digits} />
            <LevelRow label="TP3" value={lv?.tp3} digits={digits} />
            <LevelRow label="R:R" value={setup.riskReward} digits={2} />
          </div>
          {setup.reasons.length > 0 && (
            <ul className="combo-reasons">
              {setup.reasons.slice(0, 3).map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}
          <p className="combo-drawings">
            On chart: {item.drawings.structures} structure{item.drawings.structures === 1 ? '' : 's'} ·{' '}
            {item.drawings.zones} zone{item.drawings.zones === 1 ? '' : 's'} · {item.drawings.markers} marker
            {item.drawings.markers === 1 ? '' : 's'}
            {item.drawings.levelLines ? ' · entry/SL/TP lines' : ''}
          </p>
        </>
      )}

      <Link className="btn btn-sm combo-link" to={`/strategies/${item.strategy.id}`}>
        Open single-strategy analysis
      </Link>
    </article>
  );
}

export default function Combine5() {
  const { symbol, setInstrument, exchange, pair, timeframe, setTimeframe, candles, candlesLoading, candlesError, reloadCandles, status } =
    useApp();
  const overallState = useOverallPairSignal();
  const { signal: overallSignal } = overallState;
  const [picked, setPicked] = useState<string[]>(FIRST_FIVE);
  const [pickerSlot, setPickerSlot] = useState<number | null>(null);
  const [analysed, setAnalysed] = useState(false);
  const [visibility, setVisibility] = useState<DrawingVisibility>(allDrawingsVisible);
  const [slotVisible, setSlotVisible] = useState<Record<string, boolean>>({ S1: true, S2: true, S3: true, S4: true, S5: true });

  const digits =
    (pair as unknown as { digits?: number })?.digits ??
    (symbol.includes('JPY') ? 3 : /BTC|ETH|SOL|XRP/.test(symbol) ? 2 : 5);
  const live = Boolean(status?.liveConnected);

  const strategies = useMemo(
    () => picked.map((id) => getStrategyById(id)).filter((s): s is NonNullable<typeof s> => Boolean(s)),
    [picked]
  );

  const result: CombinedResult | null = useMemo(() => {
    if (!analysed || candlesLoading || strategies.length !== 5) return null;
    return analyzeFiveStrategies(strategies, candles, { timeframe });
  }, [analysed, candlesLoading, strategies, candles, timeframe]);

  // Changing any slot keeps five different strategies: if the chosen strategy
  // already sits in another slot, the two slots simply swap.
  const changeSlot = (slot: number, id: string) => {
    setPicked((prev) => {
      const next = [...prev];
      const dup = next.indexOf(id);
      if (dup >= 0 && dup !== slot) next[dup] = next[slot];
      next[slot] = id;
      return next;
    });
  };

  const chartData = useMemo(
    () => (result?.chart ? filterCombinedChartData(result.chart, visibility, slotVisible) : undefined),
    [result, visibility, slotVisible]
  );

  const openPicker = (slot: number) => setPickerSlot(slot);
  const selectFromPicker = (id: string) => {
    if (pickerSlot === null) return;
    changeSlot(pickerSlot, id);
    setPickerSlot(null);
  };

  const overallDecision = useMemo(() => (overallSignal ? buildTradeDecision(overallSignal) : null), [overallSignal]);
  const chartLevelSets = useMemo<ChartLevelSet[]>(() => {
    const base = chartData?.levelSets ?? [];
    const lv = overallDecision?.levels;
    if (!lv || (overallDecision.action !== 'BUY' && overallDecision.action !== 'SELL')) return base;
    return [
      ...base,
      {
        tag: 'RM',
        color: '#eaf6ff',
        levels: {
          entry: lv.entry,
          stopLoss: lv.stopLoss,
          takeProfit: lv.tp1,
          tp1: lv.tp1,
          tp2: lv.tp2,
          tp3: lv.tp3,
          direction: overallDecision.action === 'BUY' ? 'long' : 'short',
          tag: 'RM OVERALL',
        },
      },
    ];
  }, [chartData, overallDecision]);

  return (
    <div className="page combine-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Combine 5 Strategies</h1>
          <p className="page-sub">
            Pick five different strategies and analyse them together on one pair, one timeframe and one chart.
          </p>
        </div>
        <DemoFlag isLive={live} source={live ? 'live' : 'demo'} />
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

      <OverallPairSignal compact state={overallState} />

      {candlesError && <ErrorBox message={candlesError} onRetry={reloadCandles} />}
      {candlesLoading && <Spinner label="Loading candles…" />}

      <Card
        title="Five strategies"
        subtitle="Each slot has its own colour and S1–S5 tag on the chart. Picking a strategy already used in another slot swaps the two."
      >
        <div className="combine-slots">
          {picked.map((id, i) => {
            const current = getStrategyById(id);
            return (
              <div className="combine-slot" key={i} style={{ borderColor: `${STRATEGY_COLORS[i]}55` }}>
                <span className="combine-tag" style={{ background: STRATEGY_COLORS[i] }}>
                  {STRATEGY_TAGS[i]}
                </span>
                <button
                  type="button"
                  className="combine-select"
                  aria-label={`Change ${STRATEGY_TAGS[i]} strategy, currently ${current ? `${current.number}. ${current.name}` : id}`}
                  aria-haspopup="dialog"
                  aria-expanded={pickerSlot === i}
                  data-testid={`combine-slot-trigger-${i + 1}`}
                  onClick={() => openPicker(i)}
                >
                  <span className="combine-select-main">
                    <strong>
                      {current ? `${current.number}. ${current.name}` : id}
                    </strong>
                    <span>{current ? `${current.category} · Choose a different strategy` : 'Choose a strategy'}</span>
                  </span>
                  <span className="combine-select-change">Change</span>
                </button>
                {analysed && result?.items[i] && <ActionBadge action={result.items[i].vote} size="sm" />}
              </div>
            );
          })}
        </div>
        <div className="combine-actions">
          <button
            type="button"
            className="btn btn-gold combine-run"
            onClick={() => setAnalysed(true)}
            disabled={candlesLoading}
          >
            Analyse 5 Strategies
          </button>
          {analysed && !candlesLoading && result && (
            <span className="combine-note">
              {symbol} · {timeframe} · 5 strategies on the same candles
            </span>
          )}
        </div>
      </Card>

      <Card
        title={`Combined chart · ${symbol} · ${timeframe}`}
        subtitle={
          analysed
            ? 'All five strategies drawn together. Scroll or pinch to zoom, drag to pan.'
            : 'Press Analyse 5 Strategies to draw all five strategies on this chart.'
        }
      >
        <div className="chart-wrap">
          <CandleChart
            candles={candles}
            digits={digits}
            levels={null}
            levelSets={chartLevelSets}
            markers={chartData?.markers ?? []}
            zones={chartData?.zones ?? []}
            structures={chartData?.structures ?? []}
            overlays={[]}
            height={480}
            timeframe={timeframe}
          />
        </div>
        {analysed && result && (
          <div className="drawing-slot-controls" role="group" aria-label="Show or hide each combined strategy">
            {result.items.map((it) => (
              <button
                key={it.tag}
                type="button"
                className={`slot-toggle ${slotVisible[it.tag] ? 'on' : 'off'}`}
                style={{ borderColor: `${it.color}88` }}
                aria-pressed={slotVisible[it.tag]}
                onClick={() => setSlotVisible((v) => ({ ...v, [it.tag]: !v[it.tag] }))}
              >
                <i style={{ background: it.color }} />
                {it.tag} {it.strategy.shortName}
                <span>{slotVisible[it.tag] ? 'ON' : 'OFF'}</span>
              </button>
            ))}
          </div>
        )}
        {chartData && (
          <DrawingDetails
            structures={chartData.structures}
            zones={chartData.zones}
            digits={digits}
            title="Five-strategy drawings"
            slotStrategy={(tag) => result?.items.find((it) => it.tag === tag)?.strategy.name}
          />
        )}
        {result && !result.blocked && (
          <div className="chart-legend combine-legend" aria-label="Strategy colour legend">
            {result.items.map((it) => (
              <span key={it.tag}>
                <i style={{ background: it.color }} />
                <strong style={{ color: it.color }}>{it.tag}</strong> {it.strategy.shortName} · {it.vote}
              </span>
            ))}
          </div>
        )}
      </Card>

      {analysed && result && (
        <section
          id="chart-drawing-controls"
          className="combine-drawing-section"
          aria-labelledby="combine-drawing-controls-title"
          data-testid="chart-drawing-controls-section"
        >
          <DrawingControls
            visibility={visibility}
            onChange={setVisibility}
            title="CHART DRAWING CONTROLS"
            titleId="combine-drawing-controls-title"
            description="Use these controls to show or hide drawings detected on the chart from the validated candle data. They are not strategy-selection options and do not change the five selected strategies."
            variant="prominent"
          />
        </section>
      )}

      {pickerSlot !== null && (
        <CombineStrategyPicker
          slotIndex={pickerSlot}
          currentId={picked[pickerSlot]}
          picked={picked}
          onSelect={selectFromPicker}
          onClose={() => setPickerSlot(null)}
        />
      )}

      {analysed && result && (
        <div data-testid="combined-summary">
          <Card title="Combined overall result" subtitle="One verdict from the five strategies above.">
            {result.blocked ? (
              <div className="error-box" role="alert">
                <span>No combined signal was created. {result.blockReason}</span>
              </div>
            ) : (
              <>
                <div className="combined-verdict">
                  <ActionBadge action={result.overall.action} size="lg" />
                  <span className="combined-counts">
                    BUY {result.overall.votes.buy} · SELL {result.overall.votes.sell} · WAIT {result.overall.votes.wait}
                  </span>
                  {result.overall.signal ? (
                    <span className="pill pill-gold">
                      Confirmed by {Math.max(result.overall.votes.buy, result.overall.votes.sell)} of 5 · confidence{' '}
                      {result.overall.confidence}%
                    </span>
                  ) : (
                    <span className="pill pill-mute">No majority — no combined trade signal</span>
                  )}
                </div>

                {result.overall.signal && (
                  <div className="combo-levels combined-levels">
                    <LevelRow label="Entry" value={result.overall.entry} digits={digits} />
                    <LevelRow label="Stop Loss" value={result.overall.stopLoss} digits={digits} />
                    <LevelRow label="TP1" value={result.overall.tp1} digits={digits} />
                    <LevelRow label="TP2" value={result.overall.tp2} digits={digits} />
                    <LevelRow label="TP3" value={result.overall.tp3} digits={digits} />
                    <LevelRow label="R:R" value={result.overall.riskReward} digits={2} />
                  </div>
                )}

                <div className="combo-explain">
                  <div>
                    <h4>Agreements</h4>
                    <ul>
                      {result.agreements.map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4>Disagreements</h4>
                    {result.disagreements.length ? (
                      <ul>
                        {result.disagreements.map((t, i) => (
                          <li key={i}>{t}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>All five strategies currently point the same way — no disagreement.</p>
                    )}
                  </div>
                  <div>
                    <h4>Confirmation conditions</h4>
                    <ul>
                      {result.confirmations.map((t, i) => (
                        <li key={i}>{t}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      {analysed && result && (
        <Card title="Individual results" subtitle="Each strategy's own calculation, entry, stop loss, targets and reasons.">
          <div className="combo-grid">
            {result.items.map((item) => (
              <IndividualCard key={item.tag} item={item} digits={digits} />
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
