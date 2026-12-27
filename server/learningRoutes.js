// Express routes for the RM AI LEARNING SYSTEM.
//
// All writes accept only normalized snapshots; immutable originals are stored
// by learningStore and never overwritten. Monitoring fetches candles on the
// server and never mixes DEMO fallback into a LIVE signal.

import express from 'express';

function statusFor(err) {
  return err && Number.isInteger(err.status) ? err.status : 500;
}

function errorBody(err) {
  if (err && err.code) return { error: err.code, message: err.message || 'Learning system error' };
  return { error: 'learning_internal_error', message: 'The learning system could not complete this request.' };
}

function providerForSignal(signal, { twelveDataClient, generateDemoCandles }) {
  return async () => {
    if (signal.source === 'LIVE') {
      const live = await twelveDataClient.getCandles(signal.symbol, signal.timeframe, 420);
      if (!live || !live.ok) {
        return {
          source: 'UNAVAILABLE',
          isLive: false,
          candles: [],
          note: (live && live.message) || 'LIVE candles unavailable for outcome monitoring.',
          error: (live && live.error) || 'live_data_unavailable',
        };
      }
      return {
        source: 'LIVE',
        isLive: true,
        provider: live.provider || 'twelve-data',
        candles: live.candles || [],
        note: live.note || 'Validated LIVE candles.',
      };
    }
    const demo = generateDemoCandles(signal.symbol, signal.timeframe, 420);
    return {
      source: 'DEMO',
      isLive: false,
      provider: 'demo-generator',
      candles: demo.candles || [],
      note: demo.note || 'Simulated DEMO candles — not live market data.',
    };
  };
}

export async function runMonitoringPass(deps, options = {}) {
  const { store, twelveDataClient, generateDemoCandles } = deps;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const requestedSource = typeof options.source === 'string' ? options.source.toUpperCase() : null;
  const limit = Math.max(1, Math.min(20, Number(options.limit) || 10));
  const list = await store.listSignals({ source: requestedSource || undefined, limit: 1000 });
  const candidates = list.signals
    .filter((s) => s.action === 'BUY' || s.action === 'SELL')
    .filter((s) => !s.outcome || !s.outcome.terminal)
    .slice(0, limit);
  let processed = 0;
  const errors = [];
  for (const signal of candidates) {
    try {
      await store.monitorSignal(
        signal.id,
        providerForSignal(signal, { twelveDataClient, generateDemoCandles }),
        { now, allowLiveFetch: true }
      );
      processed += 1;
    } catch (err) {
      errors.push({ id: signal.id, error: err?.code || 'monitor_error', message: err?.message || 'Could not monitor signal.' });
    }
  }
  return { ok: true, attempted: candidates.length, processed, errors, overview: await store.overview({ now: Date.now() }) };
}

export function registerLearningRoutes(app, deps) {
  const { store } = deps;
  const router = express.Router();

  router.get('/health', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const storage = await store.storageStatus();
      res.json({
        ok: true,
        system: 'RM AI LEARNING SYSTEM',
        storage,
        persistence: storage.persistent,
        note: storage.persistent
          ? 'Signal history is stored on the persistent data disk.'
          : 'Persistent disk is not writable; records are temporary until storage is fixed.',
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/overview', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await store.overview({ now: Date.now() }));
    } catch (err) {
      next(err);
    }
  });

  router.get('/signals', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const result = await store.listSignals({
        source: typeof req.query.source === 'string' ? req.query.source : undefined,
        symbol: typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
        action: typeof req.query.action === 'string' ? req.query.action : undefined,
        limit: Number(req.query.limit) || 100,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/signals/:id', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const detail = await store.getSignalDetail(req.params.id);
      if (!detail) {
        return res.status(404).json({ error: 'signal_not_found', message: 'Signal record not found.' });
      }
      if (req.query.candles !== '1' && detail.snapshot) {
        // Keep detail responses light: original candles are large. The client
        // can explicitly request them for audit/display.
        detail.originalCandles = undefined;
        detail.topDownCandles = undefined;
      }
      return res.json(detail);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/signals', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const result = await store.recordSignal(req.body, { now: Date.now() });
      res.status(result.created ? 201 : 200).json(result);
    } catch (err) {
      if (statusFor(err) < 500) return res.status(statusFor(err)).json(errorBody(err));
      return next(err);
    }
  });

  router.post('/signals/:id/monitor', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const signal = await store.getSignal(req.params.id);
      if (!signal) return res.status(404).json({ error: 'signal_not_found', message: 'Signal record not found.' });
      const result = await store.monitorSignal(
        req.params.id,
        providerForSignal(signal, { twelveDataClient, generateDemoCandles }),
        { now: Date.now(), allowLiveFetch: true }
      );
      return res.json(result);
    } catch (err) {
      if (statusFor(err) < 500) return res.status(statusFor(err)).json(errorBody(err));
      return next(err);
    }
  });

  // Re-evaluate open signals in bounded batches. The server groups by symbol
  // and timeframe through the provider cache, and never treats LIVE
  // unavailability as DEMO data.
  router.post('/monitor', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const result = await runMonitoringPass(deps, {
        source: typeof req.body?.source === 'string' ? req.body.source.toUpperCase() : null,
        limit: Number(req.body?.limit) || 10,
        now: Date.now(),
      });
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/investigations', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await store.listInvestigations({
        source: typeof req.query.source === 'string' ? req.query.source : undefined,
        symbol: typeof req.query.symbol === 'string' ? req.query.symbol : undefined,
      }));
    } catch (err) {
      next(err);
    }
  });

  router.get('/alerts', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await store.listAlerts({ unreadOnly: req.query.unread === '1', limit: Number(req.query.limit) || 100 }));
    } catch (err) {
      next(err);
    }
  });

  router.post('/alerts/read', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      res.json(await store.markAlertsRead(req.body?.ids, { now: Date.now() }));
    } catch (err) {
      if (statusFor(err) < 500) return res.status(statusFor(err)).json(errorBody(err));
      return next(err);
    }
  });

  app.use('/api/learning', router);

  // Friendly route-level error mapping (learning errors carry an HTTP status).
  app.use('/api/learning', (err, _req, res, _next) => {
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'payload_too_large', message: 'The signal snapshot is too large to record.' });
    }
    const status = statusFor(err);
    if (status >= 500) console.error('[learning] error:', err?.code || err?.name || 'unknown');
    return res.status(status).json(errorBody(err));
  });
}
