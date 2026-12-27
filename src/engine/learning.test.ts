// @ts-nocheck — this regression test imports the untyped Node server modules
// (server/learning.js and server/learningStore.js); their runtime behavior is
// verified by Vitest, while all application TypeScript is still strictly checked.
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  evaluateSignalOutcome,
  investigateSignal,
  normalizeSignalPayload,
} from '../../server/learning.js';
import { LearningStore } from '../../server/learningStore.js';

const H1 = 3_600_000;
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

function candle(time: number, open: number, high: number, low: number, close: number) {
  return { time, open, high, low, close, volume: 1000 };
}

function baseCandles(now: number, base = 1.1) {
  const lastTime = now - 6 * H1;
  const start = lastTime - 23 * H1;
  const out = [];
  for (let i = 0; i < 24; i += 1) {
    const t = start + i * H1;
    const drift = (i - 12) * 0.00008;
    out.push(candle(t, base + drift, base + drift + 0.0005, base + drift - 0.0005, base + drift + 0.0001));
  }
  return out;
}

function strategies(action: 'BUY' | 'SELL' | 'WAIT') {
  return Array.from({ length: 30 }, (_, i) => ({
    id: `s${i + 1}`,
    number: i + 1,
    name: `Strategy ${i + 1}`,
    category: 'trend',
    action,
    valid: action !== 'WAIT',
    validDirectional: action !== 'WAIT',
    confidence: 70,
    entry: action === 'BUY' ? 1.101 : action === 'SELL' ? 1.099 : null,
    stopLoss: action === 'BUY' ? 1.098 : action === 'SELL' ? 1.102 : null,
    takeProfit: action === 'BUY' ? 1.104 : action === 'SELL' ? 1.096 : null,
    riskReward: 1.2,
    reasons: ['Test strategy evidence.'],
  }));
}

function payload(opts: {
  symbol?: string;
  action?: 'BUY' | 'SELL' | 'WAIT';
  source?: 'LIVE' | 'DEMO';
  now: number;
  base?: number;
}) {
  const action = opts.action || 'BUY';
  const base = opts.base || 1.1;
  const candles = baseCandles(opts.now, base);
  const source = opts.source || 'DEMO';
  const levels = action === 'WAIT'
    ? null
    : action === 'BUY'
      ? { entry: base + 0.001, stopLoss: base - 0.002, tp1: base + 0.004, tp2: base + 0.007, tp3: base + 0.01, riskReward: 1.2 }
      : { entry: base - 0.001, stopLoss: base + 0.002, tp1: base - 0.004, tp2: base - 0.007, tp3: base - 0.01, riskReward: 1.2 };
  return {
    symbol: opts.symbol || 'EUR/USD',
    timeframe: 'H1',
    dataSource: source,
    isLive: source === 'LIVE',
    analyzedAt: opts.now,
    candles,
    topDownCandles: { H1: candles },
    signal: {
      symbol: opts.symbol || 'EUR/USD',
      timeframe: 'H1',
      dataStatus: source,
      valid: true,
      signal: action,
      confidence: 78,
      marketCondition: 'trending',
      levels,
      strategies: strategies(action),
      timeframeRows: [{ timeframe: 'H1', action, confidence: 78, reasons: ['H1 aligned'] }],
      confidenceExplanation: 'Test confidence explanation.',
      reasons: ['Trend alignment', 'Structure confirmation'],
      supportingStrategies: ['Strategy 1'],
      conflictingStrategies: [],
    },
  };
}

describe('RM AI Learning System domain', () => {
  it('normalizes a valid analysis while preserving the original snapshot', () => {
    const now = Date.now();
    const normalized = normalizeSignalPayload(payload({ now }), { now });
    expect(normalized.ok).toBe(true);
    expect(normalized.signal.source).toBe('DEMO');
    expect(normalized.signal.strategies).toHaveLength(30);
    expect(normalized.signal.trade.tp1).toBeCloseTo(1.104, 5);
    expect(normalized.signal.originalCandles).toHaveLength(24);
  });

  it('rejects missing candles, inactive markets and contradictory sources', () => {
    const now = Date.now();
    const missing = payload({ now }) as any;
    missing.candles = [];
    expect(normalizeSignalPayload(missing, { now }).error).toBe('invalid_candles');
    expect(normalizeSignalPayload(payload({ symbol: 'USD/TRY', now }), { now }).error).toBe('market_not_active');
    const contradictory = payload({ now }) as any;
    contradictory.isLive = true;
    expect(normalizeSignalPayload(contradictory, { now }).error).toBe('source_mismatch');
  });

  it('tracks entry, TP1 and timing from subsequent candles', () => {
    const now = Date.now();
    const normalized = normalizeSignalPayload(payload({ now }), { now });
    const lastTime = normalized.signal.dataAt;
    const future = [
      candle(lastTime + H1, 1.1, 1.1045, 1.099, 1.104),
      candle(lastTime + 2 * H1, 1.104, 1.108, 1.1035, 1.107),
    ];
    const out = evaluateSignalOutcome(normalized.signal, future, { now: now + H1 });
    expect(out.entered).toBe(true);
    expect(out.tp1Reached).toBe(true);
    expect(out.tp2Reached).toBe(true);
    expect(out.tp1At).toBe(lastTime + H1);
    expect(out.status).toBe('win');
    expect(out.mfeR).toBeGreaterThan(0);
    expect(out.entryAt).toBe(lastTime + H1);
    expect(out.timeToTp1Ms).toBe(0);
    expect(out.timeToEntryMs).toBe(H1);
  });

  it('marks a candle touching both stop-loss and take-profit as AMBIGUOUS', () => {
    const now = Date.now();
    const normalized = normalizeSignalPayload(payload({ now }), { now });
    const lastTime = normalized.signal.dataAt;
    const future = [
      candle(lastTime + H1, 1.1008, 1.1018, 1.0999, 1.1015),
      candle(lastTime + 2 * H1, 1.1015, 1.112, 1.097, 1.101),
    ];
    const out = evaluateSignalOutcome(normalized.signal, future, { now: now + 2 * H1 });
    expect(out.entered).toBe(true);
    expect(out.tp1Reached).toBe(true);
    expect(out.stopLossReached).toBe(true);
    expect(out.outcome).toBe('AMBIGUOUS');
    expect(out.status).toBe('ambiguous');
    expect(out.ambiguous).toBeTruthy();
  });

  it('never treats WAIT as a completed trade', () => {
    const now = Date.now();
    const normalized = normalizeSignalPayload(payload({ now, action: 'WAIT' }), { now });
    const out = evaluateSignalOutcome(normalized.signal, [], { now });
    expect(out.outcome).toBe('WAIT');
    expect(out.entered).toBe(false);
    expect(out.status).toBe('not_a_trade');
    expect(investigateSignal(normalized.signal, out)).toBeNull();
  });

  it('creates an evidence-based investigation for an ambiguous failure', () => {
    const now = Date.now();
    const normalized = normalizeSignalPayload(payload({ now }), { now });
    const out = evaluateSignalOutcome(normalized.signal, [], { now });
    out.outcome = 'AMBIGUOUS';
    out.ambiguous = 'Same candle touched stop-loss and take-profit';
    out.mfeR = 0.2;
    out.maeR = 1;
    const inv = investigateSignal(normalized.signal, out, { now });
    expect(inv).toBeTruthy();
    expect(inv.originalPrediction.expected).toContain('BUY');
    expect(inv.originalAnalysisPreserved).toBe(true);
    expect(inv.immutableReference).toBe(normalized.signal.id);
    expect(Array.isArray(inv.possibleReasons)).toBe(true);
    expect(inv.status === 'UNRESOLVED' || inv.confidenceInExplanation >= 45).toBe(true);
  });
});

describe('RM AI Learning System persistent store', () => {
  it('records immutably, monitors outcomes, separates LIVE/DEMO and deduplicates alerts', async () => {
    const now = Date.now();
    const dir = await mkdtemp(join(tmpdir(), 'rm-learning-'));
    dirs.push(dir);
    const store = new LearningStore({ dataDir: dir });

    const demo = await store.recordSignal(payload({ now }), { now });
    expect(demo.created).toBe(true);
    const signalId = demo.signal.id;
    const originalDisk = await readFile(join(dir, 'signals', `${signalId}.json`), 'utf8');
    const unchangedBeforeOutcome = await readFile(join(dir, 'originals', `${signalId}.json`), 'utf8').catch(() => null);

    const base = baseCandles(now);
    const lastTime = base[base.length - 1].time;
    const future = [
      candle(lastTime + H1, 1.1, 1.1045, 1.099, 1.104),
      candle(lastTime + 2 * H1, 1.104, 1.106, 1.103, 1.105),
    ];
    const provider = async () => ({
      candles: [...base, ...future],
      source: 'DEMO',
      isLive: false,
      provider: 'test-fixture',
    });

    const first = await store.monitorSignal(signalId, provider, { now: now + H1 });
    expect(first.outcome.entered).toBe(true);
    expect(first.outcome.tp1Reached).toBe(true);
    expect(first.outcome.outcome).toBe('WIN_TP1');
    expect(first.newAlerts.length).toBeGreaterThan(0);
    const firstAlertCount = first.newAlerts.length;

    const second = await store.monitorSignal(signalId, provider, { now: now + H1 });
    expect(second.newAlerts).toHaveLength(0);

    expect(await readFile(join(dir, 'signals', `${signalId}.json`), 'utf8')).toBe(originalDisk);
    if (unchangedBeforeOutcome) {
      expect(await readFile(join(dir, 'originals', `${signalId}.json`), 'utf8')).toBe(unchangedBeforeOutcome);
    }

    const overview = await store.overview();
    expect(overview.summary.stats.DEMO.totalSignals).toBe(1);
    expect(overview.summary.stats.LIVE.totalSignals).toBe(0);
    expect(overview.alerts).toHaveLength(firstAlertCount + 0);

    // Reload from disk: signal, outcome and learning memory persist.
    const reloaded = new LearningStore({ dataDir: dir });
    const detail = await reloaded.getSignalDetail(signalId);
    expect(detail.signal.id).toBe(signalId);
    expect(detail.outcome.outcome).toBe('WIN_TP1');
    const memoryText = await readFile(join(dir, 'memory', 'latest.json'), 'utf8');
    expect(JSON.parse(memoryText).summary.stats.DEMO.totalSignals).toBe(1);
  });

  it('marks ambiguous candles AMBIGUOUS and creates one investigation plus alerts', async () => {
    const now = Date.now();
    const dir = await mkdtemp(join(tmpdir(), 'rm-learning-'));
    dirs.push(dir);
    const store = new LearningStore({ dataDir: dir });
    const rec = await store.recordSignal(payload({ symbol: 'GBP/USD', now, base: 1.27 }), { now });
    const id = rec.signal.id;
    const normalized = (await store.readSignal(id)) as any;
    const lastTime = normalized.dataAt;
    const future = [
      candle(lastTime + H1, 1.2708, 1.2718, 1.2698, 1.2715),
      candle(lastTime + 2 * H1, 1.2715, 1.282, 1.267, 1.271),
    ];
    const provider = async () => ({
      candles: [...normalized.originalCandles, ...future],
      source: 'DEMO',
      isLive: false,
      provider: 'test-fixture',
    });
    const result = await store.monitorSignal(id, provider, { now: now + 2 * H1 });
    expect(result.outcome.outcome).toBe('AMBIGUOUS');
    expect(result.investigation).toBeTruthy();
    expect(result.investigation.originalAnalysisPreserved).toBe(true);
    expect(result.investigation.status === 'UNRESOLVED' || result.investigation.status === 'RESOLVED').toBe(true);
    const types = result.currentAlerts.map((a: any) => a.type);
    expect(types).toContain('setup_invalid');
    expect(types).toContain('investigation_completed');
    const repeated = await store.monitorSignal(id, provider, { now: now + 2 * H1 });
    expect(repeated.newAlerts).toHaveLength(0);
  });

  it('refuses DEMO fallback for LIVE signals and reports small sample sizes', async () => {
    const now = Date.now();
    const dir = await mkdtemp(join(tmpdir(), 'rm-learning-'));
    dirs.push(dir);
    const store = new LearningStore({ dataDir: dir });
    const live = await store.recordSignal(payload({ symbol: 'XAU/USD', source: 'LIVE', action: 'SELL', now, base: 2650 }), { now });
    const id = live.signal.id;
    await expect(store.monitorSignal(id, async () => ({
      candles: [],
      source: 'DEMO',
      isLive: false,
      provider: 'demo-fallback',
    }), { now })).rejects.toMatchObject({ code: 'live_unavailable', status: 503 });

    const overview = await store.overview();
    expect(overview.summary.stats.LIVE.totalSignals).toBe(1);
    expect(overview.summary.stats.DEMO.totalSignals).toBe(0);
    const liveRankings = overview.summary.rankings.LIVE;
    expect(Array.isArray(liveRankings)).toBe(true);
    for (const row of liveRankings) {
      expect(row.sampleAdequate).toBe(false);
      expect(String(row.label || '')).toContain('Insufficient sample');
    }
  });
});
