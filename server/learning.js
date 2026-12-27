// RM AI LEARNING SYSTEM — pure domain logic.
//
// Safety and integrity rules:
//  - A recorded signal is an immutable snapshot. Outcome evaluations,
//    investigations and learning memory live in separate files.
//  - Outcomes are derived only from observed OHLC candles; missing or malformed
//    data is rejected, and a candle that touches both stop-loss and an
//    unconfirmed target is marked AMBIGUOUS rather than guessed.
//  - WAIT is never treated as a completed trade.
//  - LIVE and DEMO statistics are always computed and reported separately.
//  - Learning memory can propose an improvement, but it NEVER edits the 30
//    strategy rules and NEVER marks a proposal approved.

import { createHash } from 'node:crypto';
import { isActiveSymbol } from '../shared/activeMarkets.js';
import { TIMEFRAME_IDS } from '../shared/timeframes.js';

export const LEARNING_SOURCES = ['LIVE', 'DEMO'];
export const LEARNING_ACTIONS = ['BUY', 'SELL', 'WAIT'];
export const MIN_RANK_SAMPLE = 5;
export const DEFAULT_EXPIRY_CANDLES = 72;

export const TF_MS = {
  M1: 60_000,
  M5: 300_000,
  M15: 900_000,
  M30: 1_800_000,
  H1: 3_600_000,
  H4: 14_400_000,
  D1: 86_400_000,
  W1: 604_800_000,
};

function finite(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function num(v, fallback = null) {
  return finite(v) ? v : fallback;
}

function round(v, digits = 4) {
  if (!finite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function iso(ms) {
  if (!finite(ms)) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function canonicalHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function sanitizeCandles(input, max = 1600) {
  if (!Array.isArray(input)) return { ok: false, error: 'candles must be an array', candles: [] };
  if (input.length > max) return { ok: false, error: `candles exceed maximum of ${max}`, candles: [] };
  const out = [];
  let prev = -Infinity;
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i];
    if (!c || typeof c !== 'object') return { ok: false, error: `candle ${i} is not an object`, candles: [] };
    const time = Number(c.time);
    const open = Number(c.open);
    const high = Number(c.high);
    const low = Number(c.low);
    const close = Number(c.close);
    const volume = c.volume === undefined || c.volume === null ? 0 : Number(c.volume);
    if (![time, open, high, low, close, volume].every(Number.isFinite)) {
      return { ok: false, error: `candle ${i} has missing or non-finite OHLCV values`, candles: [] };
    }
    if (!(time > 0) || open <= 0 || high <= 0 || low <= 0 || close <= 0) {
      return { ok: false, error: `candle ${i} has invalid price/time values`, candles: [] };
    }
    if (high < Math.max(open, close) - 1e-9 || low > Math.min(open, close) + 1e-9) {
      return { ok: false, error: `candle ${i} has inconsistent OHLC bounds`, candles: [] };
    }
    if (!(time > prev)) return { ok: false, error: 'candles must be strictly increasing by timestamp', candles: [] };
    prev = time;
    out.push({ time, open, high, low, close, volume: Math.max(0, volume) });
  }
  return { ok: true, error: null, candles: out };
}

function validTradeLevels(action, entry, sl, tp1, tp2, tp3) {
  if (!['BUY', 'SELL'].includes(action)) return false;
  if (![entry, sl, tp1, tp2, tp3].every((v) => finite(v) && v > 0)) return false;
  if (action === 'BUY') {
    if (!(sl < entry)) return false;
    if (!(tp1 > entry && tp2 >= tp1 && tp3 >= tp2)) return false;
  } else {
    if (!(sl > entry)) return false;
    if (!(tp1 < entry && tp2 <= tp1 && tp3 <= tp2)) return false;
  }
  if (!(Math.abs(entry - sl) > 0)) return false;
  const risk = Math.abs(entry - sl);
  // Reject impossible risk/reward outliers that are usually bad inputs.
  for (const tp of [tp1, tp2, tp3]) {
    const r = Math.abs(tp - entry) / risk;
    if (!finite(r) || r <= 0 || r > 100) return false;
  }
  return true;
}

function compactStrategy(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    id: String(s.id || ''),
    number: Number(s.number) || 0,
    name: String(s.name || s.shortName || s.id || 'Strategy'),
    shortName: String(s.shortName || s.name || s.id || 'Strategy'),
    category: String(s.category || ''),
    action: String(s.action || ''),
    direction: String(s.direction || ''),
    confidence: num(s.confidence, 0),
    condition: String(s.condition || ''),
    riskReward: num(s.riskReward),
    entry: num(s.entry),
    stopLoss: num(s.stopLoss),
    takeProfit: num(s.takeProfit),
    validDirectional: Boolean(s.validDirectional),
    weight: num(s.weight, 0),
    excludedReason: s.excludedReason ? String(s.excludedReason) : null,
    reasons: Array.isArray(s.reasons) ? s.reasons.slice(0, 5).map(String) : [],
  };
}

function compactTimeframeRow(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    timeframe: String(row.timeframe || ''),
    weight: num(row.weight, 0),
    signal: String(row.signal || ''),
    direction: String(row.direction || ''),
    confidence: num(row.confidence, 0),
    condition: String(row.condition || ''),
    trend: String(row.trend || ''),
    adx: num(row.adx),
    rsi: num(row.rsi),
    stance: String(row.stance || 'neutral'),
    reasons: Array.isArray(row.reasons) ? row.reasons.slice(0, 4).map(String) : [],
  };
}

function compactStructure(structure) {
  if (!structure || typeof structure !== 'object') return null;
  return {
    signal: String(structure.signal || ''),
    direction: String(structure.direction || ''),
    confidence: num(structure.confidence, 0),
    trend: String(structure.trend || ''),
    adx: num(structure.adx),
    rsi: num(structure.rsi),
    volatilityPct: num(structure.volatilityPct, 0),
    condition: String(structure.condition || ''),
  };
}

/**
 * Validate and normalize a client signal snapshot into the immutable record
 * that will be written to disk. Rejects invalid, stale-by-shape or DEMO/LIVE
 * contradictory data. Never invents missing prices or levels.
 */
export function normalizeSignalPayload(payload, options = {}) {
  const now = finite(options.now) ? options.now : Date.now();
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'invalid_payload', message: 'Signal payload is required.' };
  const raw = payload.signal && typeof payload.signal === 'object' ? payload.signal : null;
  if (!raw) return { ok: false, error: 'missing_signal', message: 'A full Overall Pair Signal object is required.' };

  const symbol = String(payload.symbol || raw.symbol || '').trim().toUpperCase();
  if (!isActiveSymbol(symbol)) {
    return { ok: false, error: 'market_not_active', message: 'Only EUR/USD, GBP/USD and XAU/USD are active markets.' };
  }
  const timeframe = String(payload.timeframe || raw.timeframe || '').toUpperCase();
  if (!TIMEFRAME_IDS.includes(timeframe)) return { ok: false, error: 'invalid_timeframe', message: 'Unknown timeframe.' };

  const source = String(payload.dataSource || raw.dataStatus || '').toUpperCase();
  if (!LEARNING_SOURCES.includes(source)) {
    return { ok: false, error: 'invalid_data_source', message: 'Data source must be LIVE or DEMO.' };
  }
  if (raw.dataStatus && String(raw.dataStatus).toUpperCase() !== source) {
    return { ok: false, error: 'source_mismatch', message: 'Signal dataStatus contradicts its declared source.' };
  }
  if (payload.isLive !== undefined && Boolean(payload.isLive) !== (source === 'LIVE')) {
    return { ok: false, error: 'source_mismatch', message: 'isLive flag contradicts data source.' };
  }
  if (raw.valid !== true) {
    return { ok: false, error: 'invalid_analysis', message: 'Only a valid analysis can be recorded.' };
  }
  const action = String(raw.signal || raw.action || '').toUpperCase();
  if (!LEARNING_ACTIONS.includes(action)) {
    return { ok: false, error: 'invalid_action', message: 'Recorded signal must be BUY, SELL or WAIT.' };
  }
  const confidence = Number(raw.confidence);
  if (!finite(confidence) || confidence < 0 || confidence > 100) {
    return { ok: false, error: 'invalid_confidence', message: 'Confidence must be between 0 and 100.' };
  }

  const primaryCheck = sanitizeCandles(payload.candles || raw.candles || [], 1600);
  if (!primaryCheck.ok || primaryCheck.candles.length < 20) {
    return { ok: false, error: 'invalid_candles', message: primaryCheck.error || 'At least 20 original candles are required.' };
  }
  const originalCandles = primaryCheck.candles;
  const dataAt = originalCandles[originalCandles.length - 1].time;

  const rawLevels = raw.levels && typeof raw.levels === 'object' ? raw.levels : null;
  let trade = null;
  if (action !== 'WAIT') {
    const entry = Number(rawLevels?.entry);
    const stopLoss = Number(rawLevels?.stopLoss);
    const tp1 = Number(rawLevels?.tp1);
    const tp2 = Number(rawLevels?.tp2);
    const tp3 = Number(rawLevels?.tp3);
    if (!validTradeLevels(action, entry, stopLoss, tp1, tp2, tp3)) {
      return { ok: false, error: 'invalid_levels', message: 'BUY/SELL signals require finite, correctly ordered entry, stop-loss and TP1–TP3 levels.' };
    }
    const risk = Math.abs(entry - stopLoss);
    const rr = Math.abs(tp1 - entry) / risk;
    trade = {
      entry,
      stopLoss,
      tp1,
      tp2,
      tp3,
      riskReward: finite(Number(rawLevels.riskReward)) && Number(rawLevels.riskReward) > 0 ? Number(rawLevels.riskReward) : round(rr, 4),
      tag: String(rawLevels.tag || 'RM overall signal'),
      sourceStrategies: Array.isArray(rawLevels.sourceStrategies) ? rawLevels.sourceStrategies.map(String) : [],
    };
  }

  const strategies = (Array.isArray(raw.strategies) ? raw.strategies : []).map(compactStrategy).filter(Boolean);
  if (strategies.length < 1) return { ok: false, error: 'missing_strategies', message: 'Strategy results are required.' };
  const timeframeRows = (Array.isArray(raw.timeframeRows) ? raw.timeframeRows : []).map(compactTimeframeRow).filter(Boolean);

  const topDownInput = payload.topDownCandles && typeof payload.topDownCandles === 'object' ? payload.topDownCandles : {};
  const topDownCandles = {};
  let tdCount = 0;
  for (const tf of TIMEFRAME_IDS) {
    if (!Array.isArray(topDownInput[tf]) || topDownInput[tf].length === 0) continue;
    const check = sanitizeCandles(topDownInput[tf], 500);
    if (!check.ok) {
      return { ok: false, error: 'invalid_topdown_candles', message: `${tf}: ${check.error}` };
    }
    topDownCandles[tf] = check.candles;
    tdCount += check.candles.length;
    if (tdCount > 4000) {
      return { ok: false, error: 'payload_too_large', message: 'Original multi-timeframe candle data exceeds the recording limit.' };
    }
  }

  const createdAtRaw = payload.analyzedAt || payload.createdAt;
  const analysisAtMs = finite(Number(createdAtRaw)) ? Number(createdAtRaw) : new Date(createdAtRaw || now).getTime();
  const analysisAt = Number.isFinite(analysisAtMs) && analysisAtMs > 0 ? analysisAtMs : now;
  if (analysisAt > now + 5 * 60_000) {
    return { ok: false, error: 'invalid_analysis_time', message: 'Analysis timestamp is in the future.' };
  }
  if (dataAt > now + TF_MS[timeframe] * 2) {
    return { ok: false, error: 'future_candles', message: 'Original candle timestamps are in the future.' };
  }

  const fingerprint = canonicalHash({
    symbol,
    source,
    timeframe,
    dataAt,
    action,
    confidence: Math.round(confidence),
    score: round(Number(raw.score), 2),
    entry: trade?.entry ?? null,
    stopLoss: trade?.stopLoss ?? null,
    tp1: trade?.tp1 ?? null,
    tp2: trade?.tp2 ?? null,
    tp3: trade?.tp3 ?? null,
  });
  const id = `sig_${fingerprint.slice(0, 20)}`;

  const marketCondition = String(raw.marketCondition || raw.structure?.condition || 'Unknown');
  const record = {
    schemaVersion: 1,
    id,
    fingerprint,
    source,
    provider: payload.provider ? String(payload.provider) : source === 'LIVE' ? 'twelve-data' : 'demo-generator',
    symbol,
    exchange: payload.exchange ? String(payload.exchange) : null,
    timeframe,
    action,
    valid: true,
    demoNotice: raw.demoNotice ? String(raw.demoNotice) : null,
    confidence: Math.round(confidence),
    confidenceExplanation: String(raw.confidenceExplanation || ''),
    confidenceParts: Array.isArray(raw.confidenceParts)
      ? raw.confidenceParts.slice(0, 12).map((p) => ({ label: String(p.label || ''), points: num(p.points, 0), detail: String(p.detail || '') }))
      : [],
    score: num(Number(raw.score), 0),
    thresholds: { entry: num(raw.thresholds?.entry, 0) },
    counts: {
      buy: num(raw.counts?.buy, 0),
      sell: num(raw.counts?.sell, 0),
      wait: num(raw.counts?.wait, 0),
      consolidation: num(raw.counts?.consolidation, 0),
      noSetup: num(raw.counts?.noSetup, 0),
      invalid: num(raw.counts?.invalid, 0),
    },
    scoreParts: raw.scoreParts && typeof raw.scoreParts === 'object' ? raw.scoreParts : null,
    marketCondition,
    structure: compactStructure(raw.structure),
    strategies,
    supportingIds: (Array.isArray(raw.supporting) ? raw.supporting : strategies.filter((s) => s.action === action)).map((s) => String(s.id || '')),
    conflictingIds: (Array.isArray(raw.conflicting) ? raw.conflicting : []).map((s) => String(s.id || '')),
    timeframeRows,
    timeframeAvailable: Boolean(raw.timeframeAvailable),
    timeframeAgreement: String(raw.timeframeAgreement || ''),
    timeframeConflicts: Array.isArray(raw.timeframeConflicts) ? raw.timeframeConflicts.map(String) : [],
    reasons: Array.isArray(raw.reasons) ? raw.reasons.slice(0, 16).map(String) : [],
    trade,
    levelSources: Array.isArray(raw.levelSources) ? raw.levelSources.map(String) : [],
    originalCandles,
    topDownCandles,
    dataAt,
    dataAtIso: iso(dataAt),
    analysisAt,
    analysisAtIso: iso(analysisAt),
    recordedAt: iso(now),
    recordedAtMs: now,
    immutable: true,
  };
  return { ok: true, error: null, signal: record };
}

function candleGaps(candles, timeframe) {
  const expected = TF_MS[timeframe] || 0;
  if (!expected || candles.length < 2) return [];
  const gaps = [];
  for (let i = 1; i < candles.length; i += 1) {
    const diff = candles[i].time - candles[i - 1].time;
    if (diff > expected * 2.5) {
      gaps.push({ from: candles[i - 1].time, to: candles[i].time, missingApprox: Math.max(0, Math.round(diff / expected) - 1) });
    }
  }
  return gaps;
}

function tradeResultShell(trade, startTime) {
  return {
    entryReached: false,
    entryAt: null,
    entryAtIso: null,
    timeToEntryMs: null,
    tp1Reached: false,
    tp2Reached: false,
    tp3Reached: false,
    tp1At: null,
    tp2At: null,
    tp3At: null,
    timeToTp1Ms: null,
    timeToTp2Ms: null,
    timeToTp3Ms: null,
    stopLossReached: false,
    stopLossAt: null,
    timeToStopLossMs: null,
    highestTarget: 0,
    mfePrice: 0,
    maePrice: 0,
    mfeR: 0,
    maeR: 0,
    outcome: 'PENDING',
    status: 'waiting_entry',
    outcomeR: null,
    resolved: false,
    terminal: false,
    trailingStopAfterWin: false,
    followThroughAmbiguous: false,
    ambiguous: null,
    reason: '',
    startTime,
    lastCandleAt: null,
    expiryCandles: trade.expiryCandles || DEFAULT_EXPIRY_CANDLES,
  };
}

function touchTarget(action, candle, price) {
  return action === 'BUY' ? candle.high >= price : candle.low <= price;
}

function touchStop(action, candle, price) {
  return action === 'BUY' ? candle.low <= price : candle.high >= price;
}

/**
 * Core single-trade outcome evaluator. Exported through evaluateSignalOutcome;
 * also used for individual strategy observations. Only candles strictly after
 * the original analysis candle are considered.
 */
function evaluateTradeCore(trade, timeframe, lastAnalysisCandleTime, rawCandles, options = {}) {
  const startTime = lastAnalysisCandleTime;
  const targetLevels = [
    { idx: 1, name: 'TP1', price: trade.tp1 },
    { idx: 2, name: 'TP2', price: trade.tp2 },
    { idx: 3, name: 'TP3', price: trade.tp3 },
  ].filter((l) => finite(l.price));
  const expiryCandles = finite(trade.expiryCandles) ? trade.expiryCandles : DEFAULT_EXPIRY_CANDLES;
  const res = tradeResultShell({ ...trade, expiryCandles }, startTime);
  const risk = Math.abs(trade.entry - trade.stopLoss);
  const action = trade.action;

  const check = sanitizeCandles(rawCandles, 1600);
  if (!check.ok) {
    res.status = 'unresolved_data';
    res.outcome = 'DATA_ERROR';
    res.reason = `Monitoring data rejected: ${check.error}`;
    return { result: res, candlesUsed: [], gaps: [] };
  }
  const all = check.candles;
  const candles = all.filter((c) => c.time > startTime);
  const gaps = candleGaps([{ time: startTime, close: trade.entry }, ...candles], timeframe);
  if (candles.length === 0) {
    res.reason = 'No subsequent candles are available yet.';
    return { result: res, candlesUsed: [], gaps: [] };
  }
  res.lastCandleAt = candles[candles.length - 1].time;

  if (!(risk > 0)) {
    res.status = 'unresolved_data';
    res.outcome = 'UNUSED';
    res.reason = 'Stop-loss distance is zero; outcome cannot be evaluated.';
    return { result: res, candlesUsed: candles, gaps };
  }

  let entered = false;
  let entryTime = null;
  let highestTarget = 0;
  let won = false;
  let resolved = false;

  const markTargets = (candle, time) => {
    let touchedAny = false;
    for (const level of targetLevels) {
      if (!touchTarget(action, candle, level.price)) continue;
      touchedAny = true;
      if (level.idx > highestTarget) highestTarget = level.idx;
      if (level.idx === 1 && !res.tp1Reached) {
        res.tp1Reached = true;
        res.tp1At = time;
        res.tp1AtIso = iso(time);
        res.timeToTp1Ms = entryTime !== null ? time - entryTime : null;
      }
      if (level.idx === 2 && !res.tp2Reached) {
        res.tp2Reached = true;
        res.tp2At = time;
        res.tp2AtIso = iso(time);
        res.timeToTp2Ms = entryTime !== null ? time - entryTime : null;
      }
      if (level.idx === 3 && !res.tp3Reached) {
        res.tp3Reached = true;
        res.tp3At = time;
        res.tp3AtIso = iso(time);
        res.timeToTp3Ms = entryTime !== null ? time - entryTime : null;
      }
    }
    return touchedAny;
  };

  const updateExcursion = (candle) => {
    const favourable = action === 'BUY' ? Math.max(0, candle.high - trade.entry) : Math.max(0, trade.entry - candle.low);
    const adverse = action === 'BUY' ? Math.max(0, trade.entry - candle.low) : Math.max(0, candle.high - trade.entry);
    res.mfePrice = Math.max(res.mfePrice, favourable);
    res.maePrice = Math.max(res.maePrice, adverse);
    res.mfeR = round(res.mfePrice / risk, 4);
    res.maeR = round(res.maePrice / risk, 4);
  };

  for (const candle of candles) {
    const time = candle.time;
    if (!entered) {
      const touchesEntry = candle.low <= trade.entry && candle.high >= trade.entry;
      const touchesSl = touchStop(action, candle, trade.stopLoss);
      const touchesTp = targetLevels.some((l) => touchTarget(action, candle, l.price));
      if (!touchesEntry) {
        if (touchesSl) {
          res.stopLossReached = true;
          res.stopLossAt = time;
          res.stopLossAtIso = iso(time);
          res.status = 'invalidated';
          res.outcome = 'INVALIDATED_BEFORE_ENTRY';
          res.resolved = true;
          res.terminal = true;
          res.reason = 'Price crossed the stop-loss level without the entry being reached; setup invalidated without a trade.';
          break;
        }
        continue;
      }
      // Entry touched on this candle.
      if (touchesSl && touchesTp) {
        entered = true;
        res.entryReached = true;
        entryTime = time;
        res.entryAt = time;
        res.entryAtIso = iso(time);
        res.timeToEntryMs = time - startTime;
        updateExcursion(candle);
        markTargets(candle, time);
        res.stopLossReached = true;
        res.stopLossAt = time;
        res.stopLossAtIso = iso(time);
        res.timeToStopLossMs = 0;
        res.status = 'ambiguous';
        res.outcome = 'AMBIGUOUS';
        res.resolved = true;
        res.terminal = true;
        res.ambiguous = 'Entry, stop-loss and a take-profit target were all touched inside the same candle; ordering is unknown.';
        res.reason = res.ambiguous;
        break;
      }
      if (touchesSl) {
        entered = true;
        res.entryReached = true;
        entryTime = time;
        res.entryAt = time;
        res.entryAtIso = iso(time);
        res.timeToEntryMs = time - startTime;
        updateExcursion(candle);
        res.stopLossReached = true;
        res.stopLossAt = time;
        res.stopLossAtIso = iso(time);
        res.timeToStopLossMs = 0;
        res.status = 'ambiguous';
        res.outcome = 'AMBIGUOUS';
        res.resolved = true;
        res.terminal = true;
        res.ambiguous = 'Entry and stop-loss were touched inside the same candle; exact fill/stop ordering cannot be established.';
        res.reason = res.ambiguous;
        break;
      }
      entered = true;
      res.entryReached = true;
      entryTime = time;
      res.entryAt = time;
      res.entryAtIso = iso(time);
      res.timeToEntryMs = time - startTime;
      updateExcursion(candle);
      const touchedTp = markTargets(candle, time);
      if (res.tp3Reached) {
        res.status = 'win';
        res.outcome = 'WIN_TP3';
        res.resolved = true;
        res.terminal = true;
        res.reason = 'Entry and TP3 were reached before the stop-loss.';
        break;
      }
      if (touchedTp && res.tp1Reached) {
        won = true;
        resolved = true;
        res.status = 'win';
        res.outcome = `WIN_TP${Math.max(1, highestTarget)}`;
        res.reason = `Entry and TP${Math.max(1, highestTarget)} were reached before the stop-loss; monitoring higher targets.`;
      }
      continue;
    }

    updateExcursion(candle);
    const touchesSl = touchStop(action, candle, trade.stopLoss);
    const unreachedTpTouches = targetLevels.filter((l) => !res[`tp${l.idx}Reached`] && touchTarget(action, candle, l.price));
    if (touchesSl && unreachedTpTouches.length > 0) {
      if (won) {
        // TP1 (or higher) is already secured. Retain the confirmed result and
        // disclose that the higher-target follow-through is ambiguous.
        res.followThroughAmbiguous = true;
        res.stopLossReached = true;
        res.stopLossAt = time;
        res.stopLossAtIso = iso(time);
        res.timeToStopLossMs = entryTime !== null ? time - entryTime : null;
        res.trailingStopAfterWin = true;
        res.terminal = true;
        res.reason = `TP${highestTarget} was already secured; a later candle touched both stop-loss and ${unreachedTpTouches[0].name}, so follow-through beyond TP${highestTarget} is AMBIGUOUS.`;
        break;
      }
      markTargets(candle, time);
      res.stopLossReached = true;
      res.stopLossAt = time;
      res.stopLossAtIso = iso(time);
      res.timeToStopLossMs = entryTime !== null ? time - entryTime : null;
      res.status = 'ambiguous';
      res.outcome = 'AMBIGUOUS';
      res.resolved = true;
      res.terminal = true;
      res.ambiguous = `A single candle touched both stop-loss and ${unreachedTpTouches.map((l) => l.name).join(', ')}; exact ordering cannot be established.`;
      res.reason = res.ambiguous;
      break;
    }
    const touchedTp = markTargets(candle, time);
    if (touchedTp && res.tp1Reached && !won) {
      won = true;
      resolved = true;
      res.status = 'win';
      res.outcome = `WIN_TP${highestTarget}`;
      res.reason = `TP${highestTarget} was reached before the stop-loss.`;
    } else if (touchedTp && won) {
      res.outcome = `WIN_TP${highestTarget}`;
    }
    if (res.tp3Reached) {
      res.status = 'win';
      res.outcome = 'WIN_TP3';
      res.resolved = true;
      res.terminal = true;
      res.reason = 'TP3 was reached; target sequence complete.';
      break;
    }
    if (touchesSl) {
      res.stopLossReached = true;
      res.stopLossAt = time;
      res.stopLossAtIso = iso(time);
      res.timeToStopLossMs = entryTime !== null ? time - entryTime : null;
      if (won) {
        res.trailingStopAfterWin = true;
        res.terminal = true;
        res.reason = `TP${highestTarget} was already secured before the stop-loss was touched afterwards.`;
        break;
      }
      res.status = 'loss';
      res.outcome = 'LOSS_SL';
      res.resolved = true;
      res.terminal = true;
      res.reason = 'Stop-loss was reached before TP1.';
      break;
    }
  }

  if (!resolved && !res.terminal) {
    if (entered) {
      res.status = 'open';
      res.outcome = 'OPEN';
      res.reason = 'Entry reached, but no confirmed take-profit or stop-loss outcome yet.';
    } else if (candles.length >= expiryCandles) {
      res.status = 'expired';
      res.outcome = 'EXPIRED_UNFILLED';
      res.resolved = true;
      res.terminal = true;
      res.reason = `Entry was not reached within ${expiryCandles} subsequent candles; setup expired without a trade.`;
    } else {
      res.status = 'waiting_entry';
      res.outcome = 'PENDING';
      res.reason = 'Waiting for the proposed entry to be reached.';
    }
  }

  if (res.status === 'win') {
    res.resolved = true;
    const targetIdx = Math.min(3, Math.max(1, highestTarget));
    const tpPrice = targetIdx === 1 ? trade.tp1 : targetIdx === 2 ? trade.tp2 : trade.tp3;
    res.outcomeR = round(Math.abs(tpPrice - trade.entry) / risk, 4);
    res.highestTarget = targetIdx;
  } else if (res.status === 'loss') {
    res.outcomeR = -1;
  } else {
    res.outcomeR = null;
  }

  return { result: res, candlesUsed: candles, gaps };
}

function alertFingerprint(parts) {
  return `alt_${canonicalHash(parts).slice(0, 20)}`;
}

function movementSummary(candlesUsed, trade) {
  if (!candlesUsed || candlesUsed.length === 0) return null;
  const first = candlesUsed[0];
  const last = candlesUsed[candlesUsed.length - 1];
  let high = -Infinity;
  let low = Infinity;
  for (const c of candlesUsed) {
    high = Math.max(high, c.high);
    low = Math.min(low, c.low);
  }
  const change = last.close - first.open;
  const changePct = first.open ? (change / first.open) * 100 : null;
  return {
    fromTime: first.time,
    fromTimeIso: iso(first.time),
    toTime: last.time,
    toTimeIso: iso(last.time),
    candlesObserved: candlesUsed.length,
    firstOpen: first.open,
    lastClose: last.close,
    high,
    low,
    absoluteChange: round(change, 6),
    changePct: round(changePct, 3),
    entryPrice: trade?.entry ?? null,
  };
}

/**
 * Evaluate a recorded signal against subsequent observed candles. Returns a
 * complete, deterministic evaluation (safe to re-run as new candles arrive).
 */
export function evaluateSignalOutcome(signal, rawCandles, options = {}) {
  const now = finite(options.now) ? options.now : Date.now();
  const base = {
    signalId: signal.id,
    source: signal.source,
    symbol: signal.symbol,
    timeframe: signal.timeframe,
    action: signal.action,
    evaluatedAt: iso(now),
    evaluatedAtMs: now,
    dataSourceMatched: true,
    entered: false,
    entryAt: null,
    entryAtIso: null,
    timeToEntryMs: null,
    tp1Reached: false,
    tp2Reached: false,
    tp3Reached: false,
    tp1At: null,
    tp2At: null,
    tp3At: null,
    timeToTp1Ms: null,
    timeToTp2Ms: null,
    timeToTp3Ms: null,
    stopLossReached: false,
    stopLossAt: null,
    stopLossAtIso: null,
    timeToStopLossMs: null,
    mfeR: 0,
    maeR: 0,
    mfePrice: 0,
    maePrice: 0,
    highestTarget: 0,
    status: 'not_a_trade',
    outcome: 'WAIT',
    outcomeR: null,
    resolved: false,
    terminal: false,
    trailingStopAfterWin: false,
    followThroughAmbiguous: false,
    ambiguous: null,
    reason: '',
    lastMonitoredCandleAt: null,
    lastMonitoredCandleAtIso: null,
    candlesObserved: 0,
    dataQuality: { gaps: [], gapDetected: false, stale: false, rejected: false, note: null },
    actualMovement: null,
    strategyOutcomes: [],
  };

  if (signal.action === 'WAIT') {
    base.reason = 'WAIT is a stand-aside verdict. It is recorded for evidence but is never treated as a completed trade or win/loss.';
    return base;
  }
  if (!signal.trade) {
    base.status = 'unresolved_data';
    base.outcome = 'NO_LEVELS';
    base.reason = 'The recorded signal has no valid trade levels; outcome cannot be monitored.';
    return base;
  }

  const trade = {
    ...signal.trade,
    action: signal.action,
    expiryCandles: finite(options.expiryCandles) ? options.expiryCandles : DEFAULT_EXPIRY_CANDLES,
  };
  const check = sanitizeCandles(rawCandles, 1600);
  if (!check.ok) {
    base.status = 'unresolved_data';
    base.outcome = 'DATA_ERROR';
    base.dataQuality.rejected = true;
    base.dataQuality.note = `Market data rejected: ${check.error}`;
    base.reason = base.dataQuality.note;
    return base;
  }

  const core = evaluateTradeCore(trade, signal.timeframe, signal.dataAt, check.candles, options);
  const r = core.result;
  Object.assign(base, {
    status: r.status === 'waiting_entry' ? 'waiting_entry' : r.status,
    outcome: r.outcome,
    entered: r.entryReached,
    entryAt: r.entryAt,
    entryAtIso: r.entryAtIso,
    timeToEntryMs: r.timeToEntryMs,
    tp1Reached: r.tp1Reached,
    tp2Reached: r.tp2Reached,
    tp3Reached: r.tp3Reached,
    tp1At: r.tp1At,
    tp2At: r.tp2At,
    tp3At: r.tp3At,
    timeToTp1Ms: r.timeToTp1Ms,
    timeToTp2Ms: r.timeToTp2Ms,
    timeToTp3Ms: r.timeToTp3Ms,
    stopLossReached: r.stopLossReached,
    stopLossAt: r.stopLossAt,
    stopLossAtIso: r.stopLossAtIso,
    timeToStopLossMs: r.timeToStopLossMs,
    mfeR: r.mfeR,
    maeR: r.maeR,
    mfePrice: r.mfePrice,
    maePrice: r.maePrice,
    highestTarget: r.highestTarget,
    outcomeR: r.outcomeR,
    resolved: r.resolved,
    terminal: r.terminal,
    trailingStopAfterWin: r.trailingStopAfterWin,
    followThroughAmbiguous: r.followThroughAmbiguous,
    ambiguous: r.ambiguous,
    reason: r.reason,
    lastMonitoredCandleAt: r.lastCandleAt,
    lastMonitoredCandleAtIso: iso(r.lastCandleAt),
    candlesObserved: core.candlesUsed.length,
  });

  const staleAfter = Math.max((TF_MS[signal.timeframe] || 0) * 2, 2 * 3_600_000);
  base.dataQuality.gaps = core.gaps;
  base.dataQuality.gapDetected = core.gaps.length > 0;
  base.dataQuality.stale = Boolean(r.lastCandleAt && now - r.lastCandleAt > staleAfter);
  base.dataQuality.note = base.dataQuality.stale
    ? 'Latest monitored candle is older than the freshness window; outcome remains based only on the observed data.'
    : base.dataQuality.gapDetected
      ? 'Timestamp gaps were detected in monitored candles; touches are based on observed candles only.'
      : null;
  base.actualMovement = movementSummary(core.candlesUsed, trade);

  // Evaluate every directional individual strategy against the same subsequent
  // candles. This is real observed-outcome attribution, not a vote-count proxy.
  const strategyOutcomes = [];
  for (const s of signal.strategies || []) {
    const rec = {
      id: s.id,
      number: s.number,
      name: s.name,
      action: s.action,
      eligible: false,
      status: 'excluded',
      outcome: 'NOT_ELIGIBLE',
      outcomeR: null,
      resolved: false,
      reason: '',
    };
    if (!s.validDirectional || !['BUY', 'SELL'].includes(s.action)) {
      rec.reason = 'Not a valid directional BUY/SELL prediction.';
    } else if (![s.entry, s.stopLoss, s.takeProfit].every(finite)) {
      rec.reason = 'Strategy has no usable entry, stop-loss or take-profit.';
    } else {
      const valid = s.action === 'BUY'
        ? s.stopLoss < s.entry && s.takeProfit > s.entry
        : s.stopLoss > s.entry && s.takeProfit < s.entry;
      if (!valid) {
        rec.reason = 'Strategy trade levels are inconsistent with its direction.';
      } else {
        const one = evaluateTradeCore(
          {
            action: s.action,
            entry: s.entry,
            stopLoss: s.stopLoss,
            tp1: s.takeProfit,
            tp2: null,
            tp3: null,
            expiryCandles: 48,
          },
          signal.timeframe,
          signal.dataAt,
          check.candles,
          options
        ).result;
        rec.eligible = true;
        rec.status = one.status;
        rec.outcome = one.outcome;
        rec.outcomeR = one.outcomeR;
        rec.resolved = one.resolved;
        rec.reason = one.reason;
        rec.mfeR = one.mfeR;
        rec.maeR = one.maeR;
      }
    }
    strategyOutcomes.push(rec);
  }
  base.strategyOutcomes = strategyOutcomes;
  return base;
}

function addCandidate(list, cause, confidence, evidence, lesson, label) {
  if (!evidence.length || confidence <= 0) return;
  list.push({ cause, label, confidence: Math.min(95, Math.round(confidence)), evidence, lesson });
}

/**
 * Build an evidence-backed investigation. If no evidence supports an
 * explanation, the investigation explicitly remains UNRESOLVED.
 */
export function investigateSignal(signal, evaluation, context = {}) {
  const failureOutcomes = ['LOSS_SL', 'AMBIGUOUS', 'INVALIDATED_BEFORE_ENTRY', 'EXPIRED_UNFILLED'];
  if (!failureOutcomes.includes(evaluation.outcome)) return null;
  const now = finite(context.now) ? context.now : Date.now();
  const candidates = [];
  const gaps = evaluation.dataQuality?.gaps || [];

  if (evaluation.dataQuality?.rejected || gaps.length > 0 || evaluation.dataQuality?.stale) {
    const ev = [];
    if (evaluation.dataQuality.rejected) ev.push(`Monitoring data was rejected: ${evaluation.dataQuality.note}`);
    if (gaps.length > 0) ev.push(`${gaps.length} timestamp gap(s) were observed before/around the outcome; movement inside gaps is unobserved.`);
    if (evaluation.dataQuality.stale) ev.push('The latest monitored candle was older than the freshness window.');
    addCandidate(candidates, 'stale_or_incomplete_data', 55 + Math.min(20, gaps.length * 5), ev,
      'Reject stale or incomplete candle series before drawing conclusions; wait for a validated data refresh.');
  }

  const conflicts = signal.timeframeConflicts || [];
  if (conflicts.length > 0) {
    addCandidate(candidates, 'multi_timeframe_disagreement', 45 + Math.min(25, conflicts.length * 6),
      conflicts.slice(0, 4),
      'Require higher-timeframe agreement or reduce size when lower and higher timeframes conflict.');
  }

  if (signal.action === 'BUY' || signal.action === 'SELL') {
    const supportingCount = (signal.supportingIds || []).length;
    if (supportingCount > 0 && supportingCount <= 3) {
      addCandidate(candidates, 'weak_confirmation', 30 + (3 - supportingCount) * 6,
        [`Only ${supportingCount} strategy/strategies supported the ${signal.action} verdict (confidence ${signal.confidence}%).`],
        'Wait for broader strategy confirmation or stronger retest confirmation before committing full risk.');
    }
  }

  if (evaluation.outcome === 'LOSS_SL' && (evaluation.mfeR || 0) >= 0.4) {
    addCandidate(candidates, 'false_breakout_or_liquidity_sweep', 50 + Math.min(25, evaluation.mfeR * 12),
      [
        `Price moved ${evaluation.mfeR}R in favour of the ${signal.action} before reversing to the stop-loss.`,
        `Maximum adverse excursion reached ${evaluation.maeR}R.`,
      ],
      'A favourable move followed by a full reversal can indicate a liquidity sweep or false breakout; require a close/retest beyond the breakout level.');
  }

  if (evaluation.outcome === 'LOSS_SL' && signal.structure && Number(signal.structure.volatilityPct) >= 1.2) {
    addCandidate(candidates, 'unexpected_volatility', 35 + Math.min(25, Number(signal.structure.volatilityPct) * 8),
      [`Recorded market volatility was ${signal.structure.volatilityPct}% (${signal.structure.condition}).`],
      'Reduce risk or widen stops only when volatility evidence supports it; avoid assuming normal volatility.');
  }

  if (evaluation.outcome === 'INVALIDATED_BEFORE_ENTRY' || evaluation.outcome === 'EXPIRED_UNFILLED') {
    addCandidate(candidates, 'incorrect_entry_or_risk', 55,
      [evaluation.reason],
      'Track whether pending entries are placed too far from current price; require a nearer confirmation or accept missing the move.');
  }

  if (evaluation.outcome === 'LOSS_SL' && signal.trade && signal.trade.riskReward < 1.2) {
    addCandidate(candidates, 'poor_risk_reward', 40,
      [`Planned TP1 reward was only ${signal.trade.riskReward}R against 1R risk.`],
      'Avoid setups whose first target does not compensate for the risk; require at least 1.5R where conditions allow.');
  }

  const supportingNames = (signal.strategies || [])
    .filter((s) => (signal.supportingIds || []).includes(s.id))
    .map((s) => `${s.name} (#${s.number})`);
  if (evaluation.outcome === 'LOSS_SL' && supportingNames.length > 0) {
    addCandidate(candidates, 'failed_zone_or_structure_level', 28 + Math.min(15, supportingNames.length * 2),
      [
        `The verdict was supported by: ${supportingNames.slice(0, 5).join(', ')}.`,
        'Price traded through the planned stop-loss level, so the structure/zone used by those setups did not hold.',
      ],
      'When zone/structure strategies lose, log whether price closed beyond the level rather than relying on a wick reaction.');
  }

  addCandidate(candidates, 'trend_reversal_or_unexpected_news', 0,
    [], 'No explanation can be confirmed from price data alone.');

  candidates.sort((a, b) => b.confidence - a.confidence);
  const primary = candidates.length > 0 ? candidates[0] : null;
  const insufficient = ['LOSS_SL', 'AMBIGUOUS'].includes(evaluation.outcome) && (!primary || primary.confidence < 45);
  const unresolved = insufficient;
  const expected = signal.reasons || [];
  const actual = evaluation.actualMovement;
  const predictedText = signal.action === 'WAIT'
    ? 'Stand aside (WAIT).'
    : `${signal.action} from ${signal.trade?.entry} with stop-loss ${signal.trade?.stopLoss} and targets ${signal.trade?.tp1}, ${signal.trade?.tp2}, ${signal.trade?.tp3}.`;
  const happenedText = evaluation.outcome === 'AMBIGUOUS'
    ? evaluation.ambiguous || evaluation.reason
    : evaluation.outcome === 'LOSS_SL'
      ? `Price reached the stop-loss before TP1. MFE ${evaluation.mfeR}R, MAE ${evaluation.maeR}R.`
      : evaluation.reason;

  return {
    id: `inv_${signal.id.slice(4)}`,
    signalId: signal.id,
    source: signal.source,
    symbol: signal.symbol,
    timeframe: signal.timeframe,
    action: signal.action,
    createdAt: iso(now),
    createdAtMs: now,
    outcomeAtInvestigation: evaluation.outcome,
    originalPrediction: {
      action: signal.action,
      confidence: signal.confidence,
      entry: signal.trade?.entry ?? null,
      stopLoss: signal.trade?.stopLoss ?? null,
      tp1: signal.trade?.tp1 ?? null,
      tp2: signal.trade?.tp2 ?? null,
      tp3: signal.trade?.tp3 ?? null,
      expected: predictedText,
      reasons: expected.slice(0, 8),
    },
    actualMarketMovement: {
      outcome: evaluation.outcome,
      summary: happenedText,
      entryReached: evaluation.entered,
      stopLossReached: evaluation.stopLossReached,
      tp1Reached: evaluation.tp1Reached,
      tp2Reached: evaluation.tp2Reached,
      tp3Reached: evaluation.tp3Reached,
      mfeR: evaluation.mfeR,
      maeR: evaluation.maeR,
      movement: actual,
    },
    whatWasExpected: predictedText,
    whatActuallyHappened: happenedText,
    possibleReasons: candidates.map((c) => ({
      cause: c.cause,
      label: c.label,
      explanation: c.evidence.join(' '),
      evidence: c.evidence,
      confidence: c.confidence,
    })),
    possibleReason: primary ? primary.label : 'UNRESOLVED — insufficient evidence',
    evidence: primary ? primary.evidence : ['The recorded price evidence does not identify a specific cause.'],
    confidenceInExplanation: primary ? primary.confidence : 0,
    lesson: unresolved || !primary
      ? 'Investigation remains UNRESOLVED: not enough evidence to name a cause. Keep observing and collect more verified samples.'
      : primary.lesson,
    status: unresolved || !primary ? 'UNRESOLVED' : 'RESOLVED',
    unresolved,
    unavailableChecks: [
      'Economic calendar/news data is not connected to the Learning Center, so news cannot be confirmed or ruled out.',
      'Exact within-candle path is unavailable; intra-candle ordering is only inferred when the OHLC range forces it.',
    ],
    originalAnalysisPreserved: true,
    immutableReference: signal.id,
    note: 'The original recorded signal is stored separately and was not modified.',
  };
}

/**
 * Compare a new signal with verified historical outcomes of similar setups from
 * the same source (never mixing LIVE and DEMO). Informational only.
 */
export function compareWithHistory(signal, signals, outcomesById) {
  const same = signals.filter((s) => s.id !== signal.id && s.source === signal.source);
  let matches = same.filter(
    (s) =>
      s.symbol === signal.symbol &&
      s.timeframe === signal.timeframe &&
      s.action === signal.action &&
      s.marketCondition === signal.marketCondition
  );
  let basis = 'same market, timeframe, action and market condition';
  if (matches.length === 0) {
    matches = same.filter((s) => s.symbol === signal.symbol && s.action === signal.action);
    basis = 'same market and action (condition had no prior matches)';
  }
  const rows = matches
    .map((s) => ({ signal: s, outcome: outcomesById?.[s.id] }))
    .filter((x) => x.outcome && ['win', 'loss'].includes(x.outcome.status) && x.outcome.outcomeR !== null);
  const wins = rows.filter((x) => x.outcome.status === 'win').length;
  const losses = rows.filter((x) => x.outcome.status === 'loss').length;
  const avgR = rows.length ? round(rows.reduce((sum, x) => sum + (x.outcome.outcomeR || 0), 0) / rows.length, 3) : null;
  const avgPriorConfidence = matches.length ? Math.round(matches.reduce((sum, s) => sum + s.confidence, 0) / matches.length) : null;
  const mistakes = {};
  if (outcomesById) {
    for (const s of matches) {
      const inv = outcomesById[`investigation:${s.id}`];
      const cause = inv?.possibleReasons?.[0]?.label || inv?.possibleReason;
      if (cause && inv?.status === 'RESOLVED') mistakes[cause] = (mistakes[cause] || 0) + 1;
    }
  }
  return {
    source: signal.source,
    basis,
    priorObservations: rows.length,
    similarSignalsFound: matches.length,
    wins,
    losses,
    winRate: wins + losses > 0 ? round((wins / (wins + losses)) * 100, 1) : null,
    avgR,
    currentConfidence: signal.confidence,
    priorAverageConfidence: avgPriorConfidence,
    confirmationStrength:
      avgPriorConfidence === null
        ? 'NO_PRIOR_SAMPLE'
        : signal.confidence > avgPriorConfidence + 5
          ? 'STRONGER_THAN_PRIOR_AVERAGE'
          : signal.confidence < avgPriorConfidence - 5
            ? 'WEAKER_THAN_PRIOR_AVERAGE'
            : 'SIMILAR_TO_PRIOR_AVERAGE',
    commonMistakes: Object.entries(mistakes).map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    explanation:
      rows.length === 0
        ? 'No verified prior outcomes exist for a similar setup. This setup has no historical evidence yet.'
        : `${wins} win(s) and ${losses} loss(es) across ${rows.length} verified similar ${signal.source} outcome(s); average ${avgR}R. Historical performance informs, but does not guarantee, future results.`,
    disclaimer: 'Historical performance informs the analysis; it does not guarantee future results and never forces BUY or SELL.',
  };
}

export function buildAlertsForOutcome(signal, evaluation, priorOutcome) {
  const alerts = [];
  const add = (type, keyExtra, message) => {
    alerts.push({
      id: alertFingerprint([signal.id, type, keyExtra]),
      signalId: signal.id,
      source: signal.source,
      symbol: signal.symbol,
      timeframe: signal.timeframe,
      action: signal.action,
      type,
      severity: type === 'stop_loss' || type === 'setup_invalid' ? 'warning' : type === 'ambiguous' ? 'warning' : 'info',
      message,
      createdAt: evaluation.evaluatedAt,
      createdAtMs: evaluation.evaluatedAtMs,
      candleAt: evaluation.lastMonitoredCandleAtIso,
    });
  };
  if (signal.action === 'WAIT') return alerts;
  if (evaluation.entered && !priorOutcome?.entered) {
    add('entry_reached', 'entry', `${signal.symbol} ${signal.timeframe}: proposed ${signal.action} entry ${signal.trade?.entry} was reached.`);
  }
  if (evaluation.tp1Reached && !priorOutcome?.tp1Reached) {
    add('tp1_reached', 'tp1', `${signal.symbol} ${signal.timeframe}: TP1 ${signal.trade?.tp1} reached.`);
  }
  if (evaluation.tp2Reached && !priorOutcome?.tp2Reached) {
    add('tp2_reached', 'tp2', `${signal.symbol} ${signal.timeframe}: TP2 ${signal.trade?.tp2} reached.`);
  }
  if (evaluation.tp3Reached && !priorOutcome?.tp3Reached) {
    add('tp3_reached', 'tp3', `${signal.symbol} ${signal.timeframe}: TP3 ${signal.trade?.tp3} reached.`);
  }
  if (evaluation.stopLossReached && !priorOutcome?.stopLossReached) {
    add('stop_loss', 'sl', `${signal.symbol} ${signal.timeframe}: stop-loss ${signal.trade?.stopLoss} reached after ${signal.action}.`);
  }
  if (['invalidated', 'expired', 'ambiguous'].includes(evaluation.status) && evaluation.status !== priorOutcome?.status) {
    add('setup_invalid', evaluation.status, `${signal.symbol} ${signal.timeframe}: setup is ${evaluation.status.toUpperCase()} — ${evaluation.reason}`);
  }
  if (evaluation.followThroughAmbiguous && !priorOutcome?.followThroughAmbiguous) {
    add('ambiguous', 'followthrough', `${signal.symbol} ${signal.timeframe}: higher-target follow-through is AMBIGUOUS; the already-secured target remains recorded.`);
  }
  return alerts;
}

function emptyPerformance() {
  return {
    totalSignals: 0,
    buySignals: 0,
    sellSignals: 0,
    waitSignals: 0,
    actionableSignals: 0,
    waitingOrOpen: 0,
    wins: 0,
    losses: 0,
    ambiguous: 0,
    invalidated: 0,
    expired: 0,
    completedObservations: 0,
    resolvedObservations: 0,
    winRate: null,
    avgRiskReward: null,
    avgR: null,
    totalR: null,
    maxDrawdownR: null,
    latestSignalAt: null,
  };
}

function summarizeRows(rows) {
  const wins = rows.filter((r) => r.outcome?.status === 'win').length;
  const losses = rows.filter((r) => r.outcome?.status === 'loss').length;
  const ambiguous = rows.filter((r) => r.outcome?.status === 'ambiguous').length;
  const resolved = rows.filter((r) => r.outcome && ['win', 'loss'].includes(r.outcome.status));
  const rValues = resolved.map((r) => r.outcome.outcomeR || 0);
  const totalSignals = rows.length;
  const waitingOrOpen = rows.filter((r) => {
    const st = r.outcome?.status;
    return r.signal.action !== 'WAIT' && (!r.outcome || ['waiting_entry', 'open', 'unresolved_data'].includes(st));
  }).length;
  return {
    totalSignals,
    completed: rows.filter((r) => r.outcome?.terminal || ['win', 'loss', 'ambiguous', 'invalidated', 'expired'].includes(r.outcome?.status)).length,
    wins,
    losses,
    ambiguous,
    resolvedObservations: resolved.length,
    winRate: wins + losses > 0 ? round((wins / (wins + losses)) * 100, 1) : null,
    avgR: resolved.length ? round(rValues.reduce((a, b) => a + b, 0) / resolved.length, 3) : null,
    totalR: resolved.length ? round(rValues.reduce((a, b) => a + b, 0), 3) : null,
    waitingOrOpen,
  };
}

function maxDrawdown(resultsInTimeOrder) {
  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  for (const o of resultsInTimeOrder) {
    if (!o || !['win', 'loss'].includes(o.status) || o.outcomeR === null) continue;
    equity += o.outcomeR;
    peak = Math.max(peak, equity);
    maxDd = Math.min(maxDd, equity - peak);
  }
  return round(Math.abs(maxDd), 3);
}

function sourceStats(signals, outcomesById, source) {
  const rows = signals
    .filter((s) => s.source === source)
    .sort((a, b) => a.dataAt - b.dataAt)
    .map((signal) => ({ signal, outcome: outcomesById[signal.id] || null }));
  const stats = emptyPerformance();
  stats.totalSignals = rows.length;
  stats.buySignals = rows.filter((r) => r.signal.action === 'BUY').length;
  stats.sellSignals = rows.filter((r) => r.signal.action === 'SELL').length;
  stats.waitSignals = rows.filter((r) => r.signal.action === 'WAIT').length;
  stats.actionableSignals = stats.buySignals + stats.sellSignals;
  stats.latestSignalAt = rows.length ? rows[rows.length - 1].signal.analysisAtIso || rows[rows.length - 1].signal.recordedAt : null;
  for (const r of rows) {
    const o = r.outcome;
    if (r.signal.action === 'WAIT') continue;
    if (!o || ['waiting_entry', 'open', 'unresolved_data'].includes(o.status)) stats.waitingOrOpen += 1;
    if (o?.status === 'win') stats.wins += 1;
    if (o?.status === 'loss') stats.losses += 1;
    if (o?.status === 'ambiguous') stats.ambiguous += 1;
    if (o?.status === 'invalidated') stats.invalidated += 1;
    if (o?.status === 'expired') stats.expired += 1;
  }
  stats.completedObservations = stats.wins + stats.losses + stats.ambiguous + stats.invalidated + stats.expired;
  stats.resolvedObservations = stats.wins + stats.losses;
  stats.winRate = stats.resolvedObservations > 0 ? round((stats.wins / stats.resolvedObservations) * 100, 1) : null;
  const rrs = rows.filter((r) => r.signal.trade && finite(r.signal.trade.riskReward)).map((r) => r.signal.trade.riskReward);
  stats.avgRiskReward = rrs.length ? round(rrs.reduce((a, b) => a + b, 0) / rrs.length, 3) : null;
  const resolved = rows.filter((r) => r.outcome && ['win', 'loss'].includes(r.outcome.status) && finite(r.outcome.outcomeR));
  stats.totalR = resolved.length ? round(resolved.reduce((sum, r) => sum + r.outcome.outcomeR, 0), 3) : null;
  stats.avgR = resolved.length ? round(stats.totalR / resolved.length, 3) : null;
  stats.maxDrawdownR = resolved.length ? maxDrawdown(resolved.map((r) => r.outcome)) : null;
  stats.outcomes = undefined;
  return { stats, rows };
}

function groupPerformance(rows, keyFn) {
  const groups = new Map();
  for (const row of rows) {
    const keys = keyFn(row).filter(Boolean);
    for (const key of keys) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
  }
  return [...groups.entries()]
    .map(([key, items]) => ({ key, ...summarizeRows(items) }))
    .sort((a, b) => b.totalSignals - a.totalSignals);
}

function strategyRankings(signals, outcomesById, source) {
  const map = new Map();
  const ensure = (id, number, name, category) => {
    if (!map.has(id)) {
      map.set(id, {
        id,
        number,
        name,
        category,
        observations: 0,
        wins: 0,
        losses: 0,
        ambiguous: 0,
        winsRate: null,
        winRate: null,
        avgR: null,
        totalR: null,
        maxDrawdownR: null,
        sampleAdequate: false,
        rank: null,
        label: 'Insufficient sample',
        bestConditions: [],
        worstConditions: [],
      });
    }
    return map.get(id);
  };
  const rows = signals.filter((s) => s.source === source).sort((a, b) => a.dataAt - b.dataAt);
  for (const signal of rows) {
    for (const s of signal.strategies || []) ensure(s.id, s.number, s.name, s.category);
  }
  const conditionStats = new Map();
  for (const signal of rows) {
    const outcome = outcomesById[signal.id];
    if (!outcome || !Array.isArray(outcome.strategyOutcomes)) continue;
    for (const so of outcome.strategyOutcomes) {
      const item = ensure(so.id, so.number, so.name, '');
      if (!so.eligible) continue;
      if (so.status === 'win') item.wins += 1;
      else if (so.status === 'loss') item.losses += 1;
      else if (so.status === 'ambiguous') item.ambiguous += 1;
      if (['win', 'loss'].includes(so.status) && so.outcomeR !== null) {
        item.observations += 1;
        if (!item._r) item._r = [];
        item._r.push(so.outcomeR);
        if (!conditionStats.has(`${so.id}|${signal.marketCondition}`)) conditionStats.set(`${so.id}|${signal.marketCondition}`, { n: 0, wins: 0, r: 0 });
        const cs = conditionStats.get(`${so.id}|${signal.marketCondition}`);
        cs.n += 1;
        if (so.status === 'win') cs.wins += 1;
        cs.r += so.outcomeR;
      }
    }
  }
  for (const item of map.values()) {
    item.observations = item.wins + item.losses;
    item.winRate = item.observations ? round((item.wins / item.observations) * 100, 1) : null;
    item.sampleAdequate = item.observations >= MIN_RANK_SAMPLE;
    // Drawdown needs chronological ordering; recompute from signal rows.
    const chrono = [];
    for (const signal of rows) {
      const outcome = outcomesById[signal.id];
      const so = outcome?.strategyOutcomes?.find((x) => x.id === item.id);
      if (so && so.eligible && ['win', 'loss'].includes(so.status) && so.outcomeR !== null) {
        chrono.push({ status: so.status, outcomeR: so.outcomeR });
      }
    }
    item.avgR = item.observations ? round(chrono.reduce((sum, x) => sum + x.outcomeR, 0) / item.observations, 3) : null;
    item.totalR = item.observations ? round(chrono.reduce((sum, x) => sum + x.outcomeR, 0), 3) : null;
    item.maxDrawdownR = chrono.length ? maxDrawdown(chrono) : null;
    const cond = [...conditionStats.entries()]
      .filter(([k]) => k.startsWith(`${item.id}|`))
      .map(([k, v]) => ({ condition: k.split('|').slice(1).join('|'), observations: v.n, winRate: round((v.wins / v.n) * 100, 1), avgR: round(v.r / v.n, 3) }))
      .sort((a, b) => b.winRate - a.winRate || b.observations - a.observations);
    item.bestConditions = cond.slice(0, 2);
    item.worstConditions = [...cond].sort((a, b) => a.winRate - b.winRate).slice(0, 2);
    delete item.winsRate;
    delete item._r;
    if (!item.sampleAdequate) item.label = `Insufficient sample (${item.observations}/${MIN_RANK_SAMPLE})`;
  }
  const ranked = [...map.values()]
    .filter((x) => x.sampleAdequate)
    .sort((a, b) => (b.winRate || 0) - (a.winRate || 0) || (b.avgR || 0) - (a.avgR || 0) || b.observations - a.observations);
  ranked.forEach((x, i) => {
    x.rank = i + 1;
    x.label = `Ranked #${i + 1}`;
  });
  return [...map.values()].sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999) || a.number - b.number);
}

function buildMemoryForSource(source, stats, rankings, byMarket, byTimeframe, byCondition, failureReasons, successfulSetups, rows) {
  const adequateRankings = rankings.filter((r) => r.sampleAdequate);
  const repeatedStrategyFailures = rankings
    .filter((r) => r.losses >= 3 && (r.winRate ?? 100) < 50)
    .map((r) => ({
      strategy: `#${r.number} ${r.name}`,
      losses: r.losses,
      wins: r.wins,
      observations: r.observations,
      winRate: r.winRate,
      lesson: `Strategy #${r.number} has repeated verified failures (${r.losses} losses / ${r.observations} resolved). Treat its signals as lower confidence until retested on unseen data.`,
    }));
  const successfulUnderConditions = byCondition
    .filter((c) => c.resolvedObservations >= 2 && (c.winRate ?? 0) >= 50)
    .map((c) => ({ condition: c.key, observations: c.resolvedObservations, winRate: c.winRate, avgR: c.avgR, lesson: `${c.key} conditions produced a ${c.winRate}% win rate over ${c.resolvedObservations} resolved observations.` }));
  const fb = failureReasons.filter((f) => f.cause === 'false_breakout_or_liquidity_sweep');
  const gap = failureReasons.filter((f) => f.cause === 'stale_or_incomplete_data');
  const tfDis = failureReasons.filter((f) => f.cause === 'multi_timeframe_disagreement');
  const poorRrRows = rows.filter((r) => r.signal.trade && r.signal.trade.riskReward < 1.2 && r.outcome && ['win', 'loss', 'ambiguous'].includes(r.outcome.status));
  const entryMistakes = rows.filter((r) => r.outcome && ['invalidated', 'expired', 'ambiguous'].includes(r.outcome.status));
  return {
    source,
    generatedAt: new Date().toISOString(),
    patternCount: { rankings: adequateRankings.length, failureCauses: failureReasons.length },
    repeatedStrategyFailures,
    successfulUnderConditions,
    commonFalseBreakoutPatterns: fb.map((f) => ({ cause: f.cause, occurrences: f.count, lesson: f.lesson, examples: f.examples })),
    commonLiquiditySweepPatterns: fb.map((f) => ({ cause: f.cause, occurrences: f.count, lesson: f.lesson, note: 'Identified from MFE-then-reversal evidence; OHLC data alone cannot separate sweep from false breakout.' })),
    timeframeDisagreements: tfDis.map((f) => ({ cause: f.cause, occurrences: f.count, lesson: f.lesson })),
    poorRiskRewardSetups: poorRrRows.length
      ? [{ observations: poorRrRows.length, wins: poorRrRows.filter((r) => r.outcome.status === 'win').length, losses: poorRrRows.filter((r) => r.outcome.status === 'loss').length, lesson: 'Setups with planned TP1 reward below 1.2R are tracked separately because poor risk-to-reward amplifies small mistakes.' }]
      : [],
    recurringEntryMistakes: entryMistakes.length
      ? [{ observations: entryMistakes.length, lesson: 'Pending entries that expired, invalidated or became ambiguous should be reviewed for entry placement and confirmation.' }]
      : [],
    marketSpecificPerformance: byMarket.map((m) => ({ market: m.key, observations: m.resolvedObservations, wins: m.wins, losses: m.losses, winRate: m.winRate, avgR: m.avgR })),
    timeframeSpecificPerformance: byTimeframe.map((t) => ({ timeframe: t.key, observations: t.resolvedObservations, winRate: t.winRate, avgR: t.avgR })),
    dataGapReminders: gap.map((f) => ({ occurrences: f.count, lesson: f.lesson })),
    note: 'Learning Memory records evidence only. It does not alter any of the 30 strategy rules or rewrite history.',
    stats,
  };
}

function buildImprovementReports(source, rankings, memory) {
  const proposals = [];
  for (const r of rankings) {
    if (r.losses >= 3 && (r.winRate ?? 100) < 45) {
      proposals.push({
        id: `prop_strategy_${source}_${r.number}`,
        source,
        target: `Strategy #${r.number} ${r.name}`,
        issue: `Verified sample: ${r.wins} wins / ${r.losses} losses (win rate ${r.winRate}%, average ${r.avgR}R).`,
        proposal: 'Log this strategy as a lower-confidence confirmation source and test an additional trend/volatility filter in a separate backtest before changing any rule.',
        status: 'PROPOSED_FOR_SEPARATE_TEST',
        requiresSeparateTesting: true,
        approved: false,
        appliedToStrategy: false,
        evidence: r.worstConditions.map((c) => `${c.condition}: ${c.winRate}% across ${c.observations} observations`),
      });
    }
  }
  if (memory.recurringEntryMistakes.length >= 1) {
    proposals.push({
      id: `prop_entry_${source}`,
      source,
      target: 'Entry timing and invalidation review',
      issue: `${memory.recurringEntryMistakes[0].observations} setup(s) expired, invalidated or were ambiguous.`,
      proposal: 'Test a shorter pending-entry validity window or closer retest confirmation in a separate backtest; do not auto-apply.',
      status: 'PROPOSED_FOR_SEPARATE_TEST',
      requiresSeparateTesting: true,
      approved: false,
      appliedToStrategy: false,
      evidence: ['Review pending-entry expiry, invalidation before entry and ambiguous-candle frequency.'],
    });
  }
  return {
    source,
    generatedAt: new Date().toISOString(),
    proposals,
    policy: 'No proposal is automatically applied. Strategy rules stay unchanged until tested separately and explicitly approved.',
  };
}

function failurePatternsForSource(signals, outcomesById, investigationsById, source) {
  const map = new Map();
  for (const s of signals.filter((x) => x.source === source)) {
    const inv = investigationsById[`investigation:${s.id}`];
    if (!inv || inv.status !== 'RESOLVED' || !inv.possibleReasons || !inv.possibleReasons.length) continue;
    const primary = inv.possibleReasons[0];
    if (!map.has(primary.cause)) map.set(primary.cause, { cause: primary.cause, label: primary.label, count: 0, lesson: primary.explanation ? inv.lesson : primary.label, examples: [] });
    const item = map.get(primary.cause);
    item.count += 1;
    item.lesson = inv.lesson;
    if (item.examples.length < 5) item.examples.push(`${s.symbol} ${s.timeframe} ${s.action} → ${inv.outcomeAtInvestigation} (${inv.createdAt})`);
  }
  const total = [...map.values()].reduce((sum, x) => sum + x.count, 0);
  return [...map.values()]
    .map((x) => ({ ...x, sharePct: total ? round((x.count / total) * 100, 1) : null }))
    .sort((a, b) => b.count - a.count);
}

function successfulPatternsForSource(signals, outcomesById, source) {
  const map = new Map();
  for (const s of signals.filter((x) => x.source === source)) {
    const o = outcomesById[s.id];
    if (!o || !['win', 'loss'].includes(o.status)) continue;
    const key = `${s.marketCondition} · ${s.action} · ${s.timeframe}`;
    if (!map.has(key)) map.set(key, { key, signal: s, outcomes: [] });
    map.get(key).outcomes.push(o);
  }
  return [...map.values()]
    .map((g) => {
      const n = g.outcomes.length;
      const wins = g.outcomes.filter((o) => o.status === 'win').length;
      return {
        pattern: g.key,
        observations: n,
        wins,
        losses: n - wins,
        winRate: round((wins / n) * 100, 1),
        avgR: round(g.outcomes.reduce((sum, o) => sum + (o.outcomeR || 0), 0) / n, 3),
        sampleAdequate: n >= MIN_RANK_SAMPLE,
        topSupportingStrategies: (g.signal.strategies || []).filter((st) => st.validDirectional && st.action === g.signal.action).slice(0, 3).map((st) => `#${st.number} ${st.name}`),
      };
    })
    .sort((a, b) => (b.sampleAdequate ? 1 : 0) - (a.sampleAdequate ? 1 : 0) || b.observations - a.observations || (b.winRate || 0) - (a.winRate || 0));
}

/**
 * Build the complete Learning Center summary. LIVE and DEMO are computed
 * independently and are never merged into one performance number.
 */
export function buildLearningSummary({ signals = [], outcomesById = {}, investigationsById = {}, alerts = [], generatedAt = Date.now() }) {
  const result = {
    generatedAt: iso(generatedAt),
    generatedAtMs: generatedAt,
    sources: LEARNING_SOURCES,
    stats: {},
    rankings: {},
    marketPerformance: {},
    timeframePerformance: {},
    conditionPerformance: {},
    failureReasons: {},
    successfulPatterns: {},
    memory: {},
    improvementReports: {},
    alerts: [...alerts].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0)).slice(0, 100),
    alertCount: alerts.length,
    investigationCount: Object.keys(investigationsById).filter((k) => !k.startsWith('investigation:')).length || Object.keys(investigationsById).length,
    counts: { totalSignals: signals.length, totalAlerts: alerts.length },
    disclaimer: 'No performance statistic guarantees future results. LIVE and DEMO records are always shown separately. WAIT is never a completed trade. Ambiguous, invalidated and expired setups are excluded from win rate.',
  };
  for (const source of LEARNING_SOURCES) {
    const { stats, rows } = sourceStats(signals, outcomesById, source);
    const rankings = strategyRankings(signals, outcomesById, source);
    const byMarket = groupPerformance(rows, (r) => [r.signal.symbol]);
    const byTimeframe = groupPerformance(rows, (r) => [r.signal.timeframe]);
    const byCondition = groupPerformance(rows, (r) => [r.signal.marketCondition]);
    const failureReasons = failurePatternsForSource(signals, outcomesById, investigationsById, source);
    const successfulPatterns = successfulPatternsForSource(signals, outcomesById, source);
    const memory = buildMemoryForSource(source, stats, rankings, byMarket, byTimeframe, byCondition, failureReasons, successfulPatterns, rows);
    result.stats[source] = stats;
    result.rankings[source] = rankings;
    result.marketPerformance[source] = byMarket;
    result.timeframePerformance[source] = byTimeframe;
    result.conditionPerformance[source] = byCondition;
    result.failureReasons[source] = failureReasons;
    result.successfulPatterns[source] = successfulPatterns;
    result.memory[source] = memory;
    result.improvementReports[source] = buildImprovementReports(source, rankings, memory);
  }
  return result;
}

export function publicSignalSummary(signal) {
  return {
    id: signal.id,
    source: signal.source,
    provider: signal.provider,
    symbol: signal.symbol,
    exchange: signal.exchange,
    timeframe: signal.timeframe,
    action: signal.action,
    confidence: signal.confidence,
    score: signal.score,
    marketCondition: signal.marketCondition,
    trade: signal.trade,
    dataAt: signal.dataAt,
    dataAtIso: signal.dataAtIso,
    analysisAtIso: signal.analysisAtIso,
    recordedAt: signal.recordedAt,
    counts: signal.counts,
    structure: signal.structure,
    timeframeAgreement: signal.timeframeAgreement,
    supportsStrategyIds: signal.supportingIds,
    conflictingStrategyIds: signal.conflictingIds,
    reasons: signal.reasons,
    candlesCount: signal.originalCandles?.length || 0,
    topDownCandleCount: Object.values(signal.topDownCandles || {}).reduce((sum, arr) => sum + arr.length, 0),
    immutable: true,
  };
}

export function outcomeDecisionLabel(outcome) {
  if (!outcome) return 'Not evaluated';
  if (outcome.status === 'win') return `WIN · ${outcome.outcome.replace('WIN_', '')} reached`;
  if (outcome.status === 'loss') return 'LOSS · Stop-loss hit before TP1';
  if (outcome.status === 'ambiguous') return 'AMBIGUOUS · Stop and target in same candle';
  if (outcome.status === 'invalidated') return 'Invalidated before entry';
  if (outcome.status === 'expired') return 'Expired without entry';
  if (outcome.status === 'open') return 'Open after entry';
  if (outcome.status === 'waiting_entry') return 'Waiting for entry';
  if (outcome.status === 'not_a_trade') return 'WAIT · not a trade';
  return outcome.status || 'Unresolved';
}
