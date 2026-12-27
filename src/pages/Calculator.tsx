// Trading calculator: position size, pip value, risk, reward, risk:reward,
// margin requirement and lot sizing — pure arithmetic, no market execution.

import { useMemo, useState } from 'react';
import { Card, Stat, fmt } from '../components/ui';
import { SymbolSelect } from '../components/controls';
import { useApp } from '../state/AppContext';
import { getPair } from '../../shared/pairs.js';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD'];

export default function Calculator() {
  const { settings, symbol: contextSymbol } = useApp();
  const [symbol, setSymbol] = useState(contextSymbol);

  const pair = (getPair(symbol) ?? getPair('EUR/USD')) as {
    symbol: string;
    base: string;
    quote: string;
    digits: number;
    pipSize: number;
  };

  const [balance, setBalance] = useState(settings.accountBalance || 10000);
  const [riskPct, setRiskPct] = useState(settings.riskPercent || 1);
  const [entry, setEntry] = useState(1.085);
  const [stopLoss, setStopLoss] = useState(1.082);
  const [takeProfit, setTakeProfit] = useState(1.094);

  const digits = pair.digits;
  const pipSize = pair.pipSize || 0.0001;

  const calc = useMemo(() => {
    const riskAmount = (balance * riskPct) / 100;
    const slDistance = Math.abs(entry - stopLoss);
    const tpDistance = Math.abs(takeProfit - entry);
    const stopPips = slDistance / pipSize;
    const tpPips = tpDistance / pipSize;
    // Value of one standard lot (100,000 units of base) per pip, approximated in USD.
    let pipValueUsd = 10;
    if (pair.quote === 'JPY') pipValueUsd = (100000 * pipSize) / Math.max(entry, 0.0001);
    else if (pair.quote === 'USD') pipValueUsd = 100000 * pipSize;
    const lots = stopPips > 0 && pipValueUsd > 0 ? riskAmount / (stopPips * pipValueUsd) : 0;
    const units = lots * 100000;
    const riskReward = slDistance > 0 ? tpDistance / slDistance : null;
    const potentialProfit = lots * tpPips * pipValueUsd;
    const margin = (lots * 100000 * entry) / Math.max(1, settings.leverage);
    return { riskAmount, stopPips, tpPips, pipValueUsd, lots, units, riskReward, potentialProfit, margin };
  }, [balance, riskPct, entry, stopLoss, takeProfit, pipSize, pair, settings.leverage]);

  const invalid = !(entry > 0) || !(stopLoss > 0) || !(takeProfit > 0) || Math.abs(entry - stopLoss) < 1e-9;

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
            <SymbolSelect value={symbol} onChange={setSymbol} />
            <label className="field">
              <span className="field-label">Account balance ({settings.accountCurrency})</span>
              <input type="number" step="100" min="0" value={balance} onChange={(e) => setBalance(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Risk per trade (%)</span>
              <input type="number" step="0.1" min="0" max="100" value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Entry price</span>
              <input type="number" step="any" value={entry} onChange={(e) => setEntry(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Stop loss price</span>
              <input type="number" step="any" value={stopLoss} onChange={(e) => setStopLoss(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Take profit price</span>
              <input type="number" step="any" value={takeProfit} onChange={(e) => setTakeProfit(Number(e.target.value))} />
            </label>
            <label className="field">
              <span className="field-label">Leverage (from Settings)</span>
              <input type="number" value={settings.leverage} disabled readOnly />
            </label>
          </div>
          <p className="mute small" style={{ marginTop: 10 }}>
            Leverage is taken from your Settings profile (1:{settings.leverage}) and used only for the margin requirement estimate.
          </p>
          {invalid && (
            <div className="error-box" role="alert" style={{ marginTop: 10 }}>
              Entry, stop loss and take profit must be positive numbers, and stop loss must differ from entry.
            </div>
          )}
        </Card>

        <Card title="Position Sizing Result" subtitle={`${pair.symbol} · pip size ${pipSize} (${digits} decimals)`}>
          {invalid ? (
            <div className="mute">Enter valid prices to compute position size.</div>
          ) : (
            <>
              <div className="stat-grid">
                <Stat label="Lots" value={calc.lots.toFixed(3)} tone="gold" sub={`${Math.round(calc.units).toLocaleString()} units`} />
                <Stat label="Risk amount" value={`${fmt(calc.riskAmount, 2)} ${settings.accountCurrency}`} tone="bad" />
                <Stat label="Stop distance" value={`${calc.stopPips.toFixed(1)} pips`} />
                <Stat label="Take-profit distance" value={`${calc.tpPips.toFixed(1)} pips`} />
                <Stat label="Risk / reward" value={calc.riskReward !== null ? `${calc.riskReward.toFixed(2)} R` : '—'} tone={calc.riskReward !== null && calc.riskReward >= 2 ? 'good' : 'neutral'} />
                <Stat label="Potential profit" value={`${fmt(calc.potentialProfit, 2)} ${settings.accountCurrency}`} tone="good" />
                <Stat label="Margin required" value={`${fmt(calc.margin, 2)} ${settings.accountCurrency}`} tone="blue" />
                <Stat label="Pip value per lot (approx USD)" value={fmt(calc.pipValueUsd, 2)} />
                <Stat label="Break-even win rate" value={calc.riskReward ? `${((1 / (1 + calc.riskReward)) * 100).toFixed(1)}%` : '—'} sub="Win rate needed to break even at this R:R" />
              </div>
              <p className="mute small" style={{ marginTop: 12 }}>
                Pip value is estimated conservatively for standard lots of the selected pair; broker contracts, financing and cross-currency conversion are not included.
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
          <li>Account balance and leverage default from your Settings profile. This tool never places orders and is not connected to any broker.</li>
        </ul>
      </Card>
    </div>
  );
}

void CURRENCIES;
