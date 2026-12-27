// Trading calculator: position size, pip value, risk, reward, risk:reward,
// margin requirement and lot sizing — pure arithmetic, no market execution.

import { useMemo, useState } from 'react';
import { Card, Stat, fmt } from '../components/ui';
import { NumericInput } from '../components/controls';
import { useApp } from '../state/AppContext';
import { PairSelect } from '../components/controls';
import type { TimeframeId } from '../engine/types';

export default function Calculator() {
  const { settings, pair: contextPair } = useApp();
  const [pairSymbol, setPairSymbol] = useState(contextPair.symbol);
  const partner = useMemo(() => {
    const all = [contextPair];
    void all;
    return contextPair.symbol === pairSymbol ? contextPair : null;
  }, [contextPair, pairSymbol]);

  // Resolve pair info from shared definitions through the app pair registry.
  const { getPairInfo } = usePairLookup();
  const pair = partner ?? getPairInfo(pairSymbol);

  const [balance, setBalance] = useState(settings.accountBalance || 10000);
  const [riskPct, setRiskPct] = useState(settings.riskPercent || 1);
  const [entry, setEntry] = useState(1.085);
  const [stopLoss, setStopLoss] = useState(1.082);
  const [takeProfit, setTakeProfit] = useState(1.094);
  const [currency, setCurrency] = useState<'USD' | 'EUR' | 'GBP' | 'JPY' | 'AUD' | 'CAD' | 'CHF' | 'NZD'>('USD');

  const digits = pair.digits;
  const pipSize = pair.pipSize ?? 0.0001;

  const calc = useMemo(() => {
    const riskAmount = (balance * riskPct) / 100;
    const slDistance = Math.abs(entry - stopLoss);
    const tpDistance = Math.abs(takeProfit - entry);
    const stopPips = slDistance / pipSize;
    const tpPips = tpDistance / pipSize;
    // Value of one standard lot (100,000 units of base) per pip in quote currency.
    // For USD-quoted pairs (EUR/USD, GBP/USD, AUD/USD, NZD/USD) that is ~$10 per pip.
    const quoteIsUsd = pair.quote === 'USD';
    const usdIsQuote = quoteIsUsd;
    // Approximate pip value in USD for major quote conventions.
    let pipValuePerLotUsd = 10;
    if (pair.quote === 'JPY') pipValuePerLotUsd = 100000 * pipSize / Math.max(entry, 0.0001);
    else if (pair.quote === 'USD') pipValuePerLotUsd = 100000 * pipSize;
    else if (pair.base === 'USD') pipValuePerLotUsd = (100000 * pipSize) * 1;
    void usdIsQuote;
    const lots = stopPips > 0 && pipValuePerLotUsd > 0 ? riskAmount / (stopPips * pipValuePerLotUsd) : 0;
    const units = lots * 100000;
    const riskReward = slDistance > 0 ? tpDistance / slDistance : null;
    const potentialProfit = lots * tpPips * pipValuePerLotUsd;
    const margin = lots * 100000 * entry / Math.max(1, settings.leverage);
    return {
      riskAmount,
      stopPips,
      tpPips,
      pipValuePerLotUsd,
      lots,
      units,
      riskReward,
      potentialProfit,
      margin,
      stopLoss,
      takeProfit,
    };
  }, [balance, riskPct, entry, stopLoss, takeProfit, digits, pipSize, pair, settings.leverage]);

  const invalid = entry <= 0 || stopLoss <= 0 || takeProfit <= 0 || Math.abs(entry - stopLoss) < tiny;

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            Trading <span>Calculator</span>
          </h1>
          <p className="page-sub">Position size, pip value, risk / reward, expected profit and margin requirement. Calculations are educational arithmetic — no orders are placed.</p>
        </div>
      </div>

      <div className="two-col">
        <Card title="Inputs" subtitle="Adjust values to see results instantly">
          <div className="form-grid">
            <label className="field">
              <span className="field-label">Currency pair</span>
              <PairSelect value={pairSymbol} onChange={setPairSymbol} />
            </label>
            <label className="field">
              <span className="field-label">Account currency</span>
              <select value={currency} onChange={(e) => setCurrency(e.target.value as typeof currency)} aria-label="Account currency">
                {['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Account balance</span>
              <NumericInput value={balance} onChange={setBalance} step={100} min={0} />
            </label>
            <label className="field">
              <span className="field-label">Risk per trade (%)</span>
              <NumericInput value={riskPct} onChange={setRiskPct} step={0.1} min={0} max={100} />
            </label>
            <label className="field">
              <span className="field-label">Entry price</span>
              <NumericInput value={entry} onChange={setEntry} step={pipSize} />
            </label>
            <label className="field">
              <span className="field-label">Stop loss price</span>
              <NumericInput value={stopLoss} onChange={setStopLoss} step={pipSize} />
            </label>
            <label className="field">
              <span className="field-label">Take profit price</span>
              <NumericInput value={takeProfit} onChange={setTakeProfit} step={pipSize} />
            </label>
            <label className="field">
              <span className="field-label">Leverage (margin calc)</span>
              <NumericInput value={settings.leverage} disabled />
            </label>
          </div>
          <p className="mute small" style={{ marginTop: 10 }}>
            Leverage is taken from your Settings profile ({settings.leverage}:1) and used only for the margin requirement estimate.
          </p>
          {invalid && (
            <div className="error-box" role="alert" style={{ marginTop: 10 }}>
              Entry, stop loss and take profit must be positive numbers, and stop loss must differ from entry.
            </div>
          )}
        </Card>

        <Card title="Position Sizing Result" subtitle={`${pair.symbol} · pip size ${pipSize} (${pair.digits} decimals)`}>
          {invalid ? (
            <div className="mute">Enter valid prices to compute position size.</div>
          ) : (
            <>
              <div className="stat-grid">
                <Stat label="Lots" value={calc.lots.toFixed(3)} tone="gold" sub={`${Math.round(calc.units).toLocaleString()} units`} />
                <Stat label="Risk amount" value={`${fmt(calc.riskAmount, 2)} ${currency}`} tone="bad" />
                <Stat label="Stop distance" value={`${calc.stopPips.toFixed(1)} pips`} />
                <Stat label="Take-profit distance" value={`${calc.tpPips.toFixed(1)} pips`} />
                <Stat label="Risk / reward" value={calc.riskReward !== null ? `${calc.riskReward.toFixed(2)} R` : '—'} tone={calc.riskReward !== null && calc.riskReward >= 2 ? 'good' : 'neutral'} />
                <Stat label="Potential profit" value={`${fmt(calc.potentialProfit, 2)} ${currency}`} tone="good" />
                <Stat label="Margin required" value={`${fmt(calc.margin, 2)} ${currency}`} tone="blue" />
                <Stat label="Pip value per lot" value={`${fmt(calc.pipValuePerLotUsd, 2)} ${currency}`} />
                <Stat
                  label="Break-even win rate"
                  value={calc.riskReward ? `${((1 / (1 + calc.riskReward)) * 100).toFixed(1)}%` : '—'}
                  sub="Win rate needed to break even at this R:R"
                />
              </div>
              <p className="mute small" style={{ marginTop: 12 }}>
                Pip value is estimated conservatively in {currency} for standard lots of the selected pair; broker contracts, financing and cross-currency conversion are not included.
              </p>
            </>
          )}
        </Card>
      </div>

      <Card title="Pip & Lot Reference" subtitle="How the numbers are derived">
        <ul className="reason-list">
          <li>
            <strong>Lots</strong> = Risk amount ÷ (Stop distance in pips × pip value per standard lot).
          </li>
          <li>
            <strong>Margin</strong> = Lots × 100,000 × entry price ÷ leverage.
          </li>
          <li>
            <strong>USD-quoted pairs</strong> (EUR/USD, GBP/USD, AUD/USD, NZD/USD) use roughly $10 per pip per standard lot. <strong>USD/XXX</strong> pairs convert the pip differently and are approximated for educational purposes.
          </li>
          <li>
            This tool never places orders and is not connected to any broker.
          </li>
        </ul>
      </Card>
    </div>
  );
}
