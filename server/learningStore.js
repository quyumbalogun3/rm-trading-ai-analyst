// Persistent, file-backed store for the RM AI Learning System.
//
// Layout (under /data/rm-learning by default):
//   signals/<id>.json          write-once immutable original analysis
//   evaluations/<id>.json      derived outcome, overwritten as candles advance
//   investigations/<id>.json   write-once first completed investigation
//   alerts/<id>.json           write-once alert events (deduplicated by id)
//   memory/latest.json         derived learning summary / memory snapshot
//   alertsRead.json            read-state only; never modifies alert records
//
// Only the original signal directory is write-once. No method updates or
// deletes a signal snapshot, and monitoring never writes into signals/.

import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  normalizeSignalPayload,
  sanitizeCandles,
  evaluateSignalOutcome,
  investigateSignal,
  buildAlertsForOutcome,
  buildLearningSummary,
  compareWithHistory,
  publicSignalSummary,
  outcomeDecisionLabel,
  canonicalHash,
} from './learning.js';

export class LearningError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'LearningError';
    this.code = code;
    this.status = status;
  }
}

function safeId(id) {
  return /^[a-z0-9_]{3,80}$/i.test(String(id || '')) ? String(id) : null;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (err) {
    if (err?.code === 'ENOENT') return fallback;
    if (err instanceof SyntaxError) {
      const e = new LearningError('corrupt_store', `Stored record ${path.basename(file)} is not valid JSON.`, 500);
      throw e;
    }
    throw err;
  }
}

async function listJsonFiles(dir) {
  let names;
  try {
    names = await fsp.readdir(dir);
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
  return names.filter((n) => n.endsWith('.json')).sort();
}

export class LearningStore {
  constructor(options = {}) {
    this.explicitDir = options.dataDir || process.env.LEARNING_DATA_DIR || null;
    this.preferredRoot = path.resolve(this.explicitDir || '/data/rm-learning');
    this.fallbackRoot = path.resolve(options.fallbackDir || path.join('/tmp', 'rm-learning-data'));
    this.root = null;
    this.persistent = false;
    this.storageWarning = null;
    this.queue = Promise.resolve();
  }

  enqueue(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async _tryInit(root) {
    const dirs = ['signals', 'evaluations', 'investigations', 'alerts', 'memory'];
    await fsp.mkdir(root, { recursive: true });
    for (const d of dirs) await fsp.mkdir(path.join(root, d), { recursive: true });
    const probe = path.join(root, `.write-probe-${process.pid}`);
    await fsp.writeFile(probe, 'ok', { flag: 'w' });
    await fsp.unlink(probe);
    return root;
  }

  async ensure() {
    if (this.root) return this;
    try {
      this.root = await this._tryInit(this.preferredRoot);
      this.persistent = true;
    } catch (err) {
      this.storageWarning = `Preferred learning storage ${this.preferredRoot} is not writable (${err?.code || err?.message}); using temporary fallback ${this.fallbackRoot}.`;
      this.root = await this._tryInit(this.fallbackRoot);
      this.persistent = false;
    }
    return this;
  }

  storageStatus() {
    return {
      persistent: this.persistent,
      storagePath: this.root,
      preferredPath: this.preferredRoot,
      warning: this.storageWarning,
      note: this.persistent
        ? 'Learning history is stored in the persistent data directory.'
        : 'Learning history is stored in a temporary fallback directory and may not survive redeployment.',
    };
  }

  dir(name) {
    return path.join(this.root, name);
  }

  file(name, id) {
    const s = safeId(id);
    if (!s) throw new LearningError('invalid_id', 'Invalid record identifier.', 400);
    return path.join(this.dir(name), `${s}.json`);
  }

  async writeOnce(name, id, value) {
    const file = this.file(name, id);
    try {
      const handle = await fsp.open(file, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify(value, null, 2), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      return { created: true, file };
    } catch (err) {
      if (err?.code === 'EEXIST') return { created: false, file };
      throw err;
    }
  }

  async writeAtomic(name, id, value) {
    const file = this.file(name, id);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(tmp, file);
    return file;
  }

  async readMany(name) {
    const out = [];
    for (const n of await listJsonFiles(this.dir(name))) {
      const id = n.replace(/\.json$/, '');
      if (!safeId(id)) continue;
      const value = await readJson(this.file(name, id));
      if (value) out.push(value);
    }
    return out;
  }

  async readSignal(id) {
    const s = safeId(id);
    if (!s) return null;
    return readJson(this.file('signals', s));
  }

  async readEvaluation(id) {
    const s = safeId(id);
    if (!s) return null;
    return readJson(this.file('evaluations', s));
  }

  async readInvestigation(id) {
    const s = safeId(id);
    if (!s) return null;
    return readJson(this.file('investigations', s));
  }

  async _snapshot() {
    const signals = await this.readMany('signals');
    signals.sort((a, b) => b.dataAt - a.dataAt || (b.recordedAtMs || 0) - (a.recordedAtMs || 0));
    const evaluations = await this.readMany('evaluations');
    const outcomesById = {};
    evaluations.forEach((e) => { outcomesById[e.signalId] = e; });
    const investigations = await this.readMany('investigations');
    const investigationsById = {};
    investigations.forEach((inv) => { investigationsById[`investigation:${inv.signalId}`] = inv; });
    const alerts = await this.readMany('alerts');
    alerts.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    return { signals, evaluations, outcomesById, investigations, investigationsById, alerts };
  }

  _buildSummary(snap) {
    return buildLearningSummary({
      signals: snap.signals,
      outcomesById: snap.outcomesById,
      investigationsById: snap.investigationsById,
      alerts: snap.alerts,
      generatedAt: Date.now(),
    });
  }

  async _recomputeDerived(snapOverride = null) {
    let snap = snapOverride || (await this._snapshot());
    let summary = this._buildSummary(snap);
    let addedRepeated = false;
    // Repeated-mistake alerts: at least 3 resolved investigations naming the
    // same cause in the same LIVE/DEMO source. Alert id is cause-based, so it
    // can never duplicate across monitoring passes.
    for (const source of ['LIVE', 'DEMO']) {
      for (const failure of summary.failureReasons[source] || []) {
        if (failure.count < 3) continue;
        const id = `alt_repeat_${canonicalHash([source, failure.cause]).slice(0, 16)}`;
        const exists = snap.alerts.some((a) => a.id === id);
        if (exists) continue;
        const alert = {
          id,
          signalId: null,
          source,
          symbol: null,
          timeframe: null,
          action: null,
          type: 'repeated_mistake',
          severity: 'warning',
          message: `${source}: repeated mistake detected — "${failure.label}" occurred ${failure.count} times in resolved investigations.`,
          createdAt: summary.generatedAt,
          createdAtMs: summary.generatedAtMs,
          candleAt: null,
          cause: failure.cause,
          occurrences: failure.count,
        };
        const wrote = await this.writeOnce('alerts', id, alert);
        if (wrote.created) addedRepeated = true;
      }
    }
    if (addedRepeated) {
      snap = await this._snapshot();
      summary = this._buildSummary(snap);
    }
    await this.writeAtomic('memory', 'latest', {
      schemaVersion: 1,
      generatedAt: summary.generatedAt,
      source: 'RM AI LEARNING SYSTEM',
      disclaimer: summary.disclaimer,
      summary,
      storage: this.storageStatus(),
    });
    return { summary, snap };
  }

  async recordSignal(payload, options = {}) {
    return this.enqueue(async () => {
      await this.ensure();
      const normalized = normalizeSignalPayload(payload, options);
      if (!normalized.ok) throw new LearningError(normalized.error, normalized.message, 422);
      const signal = normalized.signal;
      const wrote = await this.writeOnce('signals', signal.id, signal);
      if (!wrote.created) {
        const existing = await this.readSignal(signal.id);
        if (!existing || existing.fingerprint !== signal.fingerprint) {
          throw new LearningError('fingerprint_collision', 'A different signal already exists under this id; refusing to overwrite it.', 409);
        }
        const snap = await this._snapshot();
        return {
          created: false,
          duplicate: true,
          signal: publicSignalSummary(existing),
          outcome: snap.outcomesById[existing.id] || null,
          investigation: snap.investigationsById[`investigation:${existing.id}`] || null,
          historicalComparison: compareWithHistory(existing, snap.signals, {
            ...snap.outcomesById,
            ...Object.fromEntries(Object.entries(snap.investigationsById).map(([k, v]) => [k, v])),
          }),
          summary: await this._recomputeDerived(snap).then((x) => x.summary),
          storage: this.storageStatus(),
        };
      }
      const snap = await this._snapshot();
      const history = compareWithHistory(signal, snap.signals, snap.outcomesById);
      const { summary } = await this._recomputeDerived(snap);
      return {
        created: true,
        duplicate: false,
        signal: publicSignalSummary(signal),
        outcome: snap.outcomesById[signal.id] || null,
        investigation: null,
        historicalComparison: history,
        summary,
        storage: this.storageStatus(),
      };
    });
  }

  /**
   * Evaluate one signal using candles supplied by the server-side provider.
   * `candlesProvider(signal)` must return { candles, source, isLive, provider }.
   * A LIVE signal is never evaluated with DEMO candles (and vice versa).
   */
  async monitorSignal(id, candlesProvider, options = {}) {
    return this.enqueue(async () => {
      await this.ensure();
      const signal = await this.readSignal(id);
      if (!signal) throw new LearningError('not_found', 'Recorded signal not found.', 404);
      const now = Number.isFinite(options.now) ? options.now : Date.now();

      if (signal.action === 'WAIT') {
        const evaluation = evaluateSignalOutcome(signal, [], { now });
        await this.writeAtomic('evaluations', signal.id, evaluation);
        const { summary } = await this._recomputeDerived();
        return {
          signal: publicSignalSummary(signal),
          outcome: evaluation,
          decision: outcomeDecisionLabel(evaluation),
          investigation: null,
          newAlerts: [],
          summary,
        };
      }

      const supplied = await candlesProvider(signal);
      const suppliedSource = String(supplied?.source || '').toUpperCase();
      if (signal.source === 'LIVE' && !(suppliedSource === 'LIVE' && supplied?.isLive === true)) {
        throw new LearningError('live_unavailable', supplied?.note || 'Validated LIVE candles are unavailable for monitoring; the LIVE outcome was not updated.', 503);
      }
      if (signal.source === 'DEMO' && suppliedSource === 'LIVE') {
        throw new LearningError('source_mismatch', 'A DEMO signal cannot be evaluated with LIVE candles; LIVE and DEMO outcomes stay separate.', 409);
      }
      const check = sanitizeCandles(supplied?.candles, 1600);
      if (!check.ok) {
        throw new LearningError('invalid_monitoring_data', `Monitoring candles rejected: ${check.error}`, 422);
      }

      const priorOutcome = await this.readEvaluation(signal.id);
      const evaluation = evaluateSignalOutcome(signal, check.candles, { now });
      // Persist the derived evaluation first, then immutable alerts/investigation.
      await this.writeAtomic('evaluations', signal.id, evaluation);

      const newAlerts = [];
      const generatedAlerts = buildAlertsForOutcome(signal, evaluation, priorOutcome);
      for (const alert of generatedAlerts) {
        const wrote = await this.writeOnce('alerts', alert.id, alert);
        if (wrote.created) newAlerts.push(alert);
      }

      let investigation = await this.readInvestigation(signal.id);
      let investigationCreated = false;
      const needsInvestigation = ['LOSS_SL', 'AMBIGUOUS', 'INVALIDATED_BEFORE_ENTRY', 'EXPIRED_UNFILLED'].includes(evaluation.outcome);
      if (!investigation && needsInvestigation) {
        investigation = investigateSignal(signal, evaluation, { now });
        if (investigation) {
          const wrote = await this.writeOnce('investigations', investigation.id, investigation);
          investigationCreated = wrote.created;
          if (investigationCreated) {
            const alert = {
              id: `alt_${canonicalHash([signal.id, 'investigation_completed']).slice(0, 20)}`,
              signalId: signal.id,
              source: signal.source,
              symbol: signal.symbol,
              timeframe: signal.timeframe,
              action: signal.action,
              type: 'investigation_completed',
              severity: investigation.status === 'UNRESOLVED' ? 'info' : 'warning',
              message: `${signal.symbol} ${signal.timeframe}: investigation completed — ${investigation.status} (${investigation.possibleReason}).`,
              createdAt: evaluation.evaluatedAt,
              createdAtMs: evaluation.evaluatedAtMs,
              candleAt: evaluation.lastMonitoredCandleAtIso,
            };
            const wroteAlert = await this.writeOnce('alerts', alert.id, alert);
            if (wroteAlert.created) newAlerts.push(alert);
          }
        }
      }

      const { summary, snap } = await this._recomputeDerived();
      const history = compareWithHistory(signal, snap.signals, {
        ...snap.outcomesById,
        ...snap.investigationsById,
      });
      return {
        signal: publicSignalSummary(signal),
        outcome: evaluation,
        decision: outcomeDecisionLabel(evaluation),
        investigation,
        investigationCreated,
        historicalComparison: history,
        newAlerts,
        currentAlerts: snap.alerts.filter((a) => a.signalId === signal.id),
        summary,
      };
    });
  }

  async overview(options = {}) {
    await this.ensure();
    const snap = await this._snapshot();
    const summary = this._buildSummary(snap);
    const recent = snap.signals.slice(0, Math.max(1, Math.min(50, Number(options.limit) || 12))).map((signal) => ({
      ...publicSignalSummary(signal),
      outcome: snap.outcomesById[signal.id] || null,
      investigationStatus: snap.investigationsById[`investigation:${signal.id}`]?.status || null,
      hasInvestigation: Boolean(snap.investigationsById[`investigation:${signal.id}`]),
    }));
    return {
      summary,
      recentSignals: recent,
      alerts: summary.alerts,
      storage: this.storageStatus(),
      generatedAt: iso(Date.now()),
      counts: {
        signals: snap.signals.length,
        evaluations: snap.evaluations.length,
        investigations: snap.investigations.length,
        alerts: snap.alerts.length,
      },
    };
  }

  async listSignals(filters = {}) {
    await this.ensure();
    const snap = await this._snapshot();
    let rows = snap.signals.map((signal) => ({
      ...publicSignalSummary(signal),
      outcome: snap.outcomesById[signal.id] || null,
      investigationStatus: snap.investigationsById[`investigation:${signal.id}`]?.status || null,
      hasInvestigation: Boolean(snap.investigationsById[`investigation:${signal.id}`]),
    }));
    const source = String(filters.source || '').toUpperCase();
    const symbol = String(filters.symbol || filters.market || '').toUpperCase();
    const timeframe = String(filters.timeframe || '').toUpperCase();
    const action = String(filters.action || '').toUpperCase();
    const status = String(filters.status || '').toLowerCase();
    if (source && source !== 'ALL') rows = rows.filter((r) => r.source === source);
    if (symbol) rows = rows.filter((r) => r.symbol === symbol);
    if (timeframe) rows = rows.filter((r) => r.timeframe === timeframe);
    if (action) rows = rows.filter((r) => r.action === action);
    if (status) rows = rows.filter((r) => (filters.onlyInvestigated ? r.hasInvestigation : true) && (r.outcome?.status || 'pending').toLowerCase().includes(status));
    if (filters.onlyInvestigated === true) rows = rows.filter((r) => r.hasInvestigation);
    const offset = Math.max(0, Number(filters.offset) || 0);
    const limit = Math.max(1, Math.min(200, Number(filters.limit) || 50));
    return { total: rows.length, offset, limit, signals: rows.slice(offset, offset + limit), storage: this.storageStatus() };
  }

  async listInvestigations(filters = {}) {
    await this.ensure();
    const snap = await this._snapshot();
    let rows = snap.investigations;
    const source = String(filters.source || '').toUpperCase();
    if (source && source !== 'ALL') rows = rows.filter((r) => r.source === source);
    if (filters.status) rows = rows.filter((r) => r.status === String(filters.status).toUpperCase());
    if (filters.symbol) rows = rows.filter((r) => r.symbol === String(filters.symbol).toUpperCase());
    rows = [...rows].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    return { total: rows.length, investigations: rows, storage: this.storageStatus() };
  }

  async getSignalDetail(id, options = {}) {
    await this.ensure();
    const signal = await this.readSignal(id);
    if (!signal) throw new LearningError('not_found', 'Recorded signal not found.', 404);
    const snap = await this._snapshot();
    const outcome = snap.outcomesById[signal.id] || null;
    const investigation = snap.investigationsById[`investigation:${signal.id}`] || null;
    const historicalComparison = compareWithHistory(signal, snap.signals, {
      ...snap.outcomesById,
      ...snap.investigationsById,
    });
    const alertState = await this._readAlertState();
    const alerts = snap.alerts.filter((a) => a.signalId === signal.id).map((a) => ({ ...a, read: alertState.includes(a.id) }));
    return {
      signal,
      summary: publicSignalSummary(signal),
      outcome,
      decision: outcomeDecisionLabel(outcome),
      investigation,
      alerts,
      historicalComparison,
      storage: this.storageStatus(),
      note:
        options.includeCandles === true
          ? 'Full original candle snapshot is included.'
          : 'Original candle snapshot is stored immutably; request with includeCandles=1 to include it.',
      ...(options.includeCandles === true ? { originalCandles: signal.originalCandles, topDownCandles: signal.topDownCandles } : {}),
    };
  }

  async _readAlertState() {
    const state = await readJson(path.join(this.root, 'alertsRead.json'), []);
    return Array.isArray(state) ? state : [];
  }

  async listAlerts(filters = {}) {
    await this.ensure();
    const snap = await this._snapshot();
    const alertState = await this._readAlertState();
    let rows = snap.alerts.map((a) => ({ ...a, read: alertState.includes(a.id) }));
    const source = String(filters.source || '').toUpperCase();
    if (source && source !== 'ALL') rows = rows.filter((a) => a.source === source);
    if (filters.unread === true || filters.unread === '1') rows = rows.filter((a) => !a.read);
    const limit = Math.max(1, Math.min(200, Number(filters.limit) || 100));
    return {
      total: rows.length,
      unread: rows.filter((a) => !a.read).length,
      alerts: rows.slice(0, limit),
      storage: this.storageStatus(),
    };
  }

  async markAlertsRead(ids) {
    return this.enqueue(async () => {
      await this.ensure();
      const current = new Set(await this._readAlertState());
      const incoming = Array.isArray(ids) ? ids : ids === true ? (await this._snapshot()).alerts.map((a) => a.id) : [];
      for (const id of incoming) {
        const s = safeId(id);
        if (s) current.add(s);
      }
      await this.writeAtomic('memory', 'alertsRead', [...current].sort());
      // The writeAtomic helper uses memory dir when name=memory; also mirror
      // the expected root file name for the reader above.
      await fsp.rename(path.join(this.dir('memory'), 'alertsRead.json'), path.join(this.root, 'alertsRead.json'));
      return { marked: incoming.length, unread: 0 };
    });
  }
}

export default LearningStore;
