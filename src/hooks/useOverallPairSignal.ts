// Shared data loader for RM OVERALL PAIR SIGNAL.
// Loads the selected pair's candles for every timeframe (M1..W1) from the same
// /api/market/candles endpoint the chart uses, then runs the overall engine on
// the current timeframe series + all 8 timeframe series. Recomputes whenever
// the pair, exchange, timeframe, market data or reload tick changes.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { recordLearningSignal } from '../api/client';
import { useApp } from '../state/AppContext';
import { loadCandles, type CandlePayload } from '../api/marketCache';
import type { CandleProvenanceInput } from '../engine/provenance';
import { STRATEGIES } from '../engine/strategies/registry';
import { analyzeOverallPairSignal, type OverallPairSignal } from '../engine/overallSignal';
import type { Candle, TimeframeId } from '../engine/types';

export const OVERALL_TF_ORDER: TimeframeId[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];

interface TfState {
  key: string;
  data: Partial<Record<TimeframeId, Candle[]>>;
  provenance: Partial<Record<TimeframeId, CandleProvenanceInput>>;
  done: boolean;
}

export interface OverallPairSignalState {
  signal: OverallPairSignal | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  learningRecordStatus: 'idle' | 'recording' | 'recorded' | 'error';
  learningSignalId: string | null;
  learningRecordError: string | null;
}

export function useOverallPairSignal(): OverallPairSignalState {
  const {
    symbol,
    exchange,
    timeframe,
    candles,
    candleProvenance,
    candlesLoading,
    reloadCandles,
  } = useApp();
  const [tick, setTick] = useState(0);
  const [learningRecordStatus, setLearningRecordStatus] = useState<'idle' | 'recording' | 'recorded' | 'error'>('idle');
  const [learningSignalId, setLearningSignalId] = useState<string | null>(null);
  const [learningRecordError, setLearningRecordError] = useState<string | null>(null);
  const lastLearningFingerprint = useRef<string>('');
  const key = `${symbol}|${exchange || ''}`;
  const [tfState, setTfState] = useState<TfState>({ key: '', data: {}, provenance: {}, done: false });

  useEffect(() => {
    let alive = true;
    setTfState((prev) => (prev.key === key ? { ...prev, done: false } : { key, data: {}, provenance: {}, done: false }));
    const force = tick > 0;
    Promise.allSettled(
      OVERALL_TF_ORDER.map((tf) =>
        loadCandles(symbol, tf, 320, force, exchange).then((payload: CandlePayload) => [tf, payload] as const)
      )
    ).then((results) => {
      if (!alive) return;
      const map: Partial<Record<TimeframeId, Candle[]>> = {};
      const provenance: Partial<Record<TimeframeId, CandleProvenanceInput>> = {};
      for (const result of results) {
        if (result.status === 'fulfilled') {
          const [tf, payload] = result.value;
          if (payload.candles && payload.candles.length) { map[tf] = payload.candles;
            provenance[tf] = payload; }
        }
      }
      setTfState({ key, data: map, provenance, done: true });
    });
    return () => {
      alive = false;
    };
  }, [key, tick, symbol, exchange]);

  const topDown = tfState.key === key && tfState.done ? tfState.data : null;
  const topDownProvenance = tfState.key === key && tfState.done ? tfState.provenance : null;
  const error =
    topDown && Object.keys(topDown).length === 0
      ? 'Unable to load multi-timeframe candles for this instrument. The overall signal is withheld until data is available.'
      : null;

  const signal = useMemo(() => {
    if (!topDown || !topDownProvenance || candlesLoading) return null;
    try {
      return analyzeOverallPairSignal({
        strategies: STRATEGIES,
        candles,
        timeframe,
        topDown,
        symbol,
        exchange,
        // LIVE is only allowed from verified provenance on the actual candle
        // payload; a separate provider status flag can never promote DEMO data.
        dataSource: candleProvenance?.isLive ? 'LIVE' : 'DEMO',
        isLive: Boolean(candleProvenance?.isLive),
        provenance: candleProvenance,
        topDownProvenance,
      });
    } catch (err) {
      return null;
    }
  }, [topDown, topDownProvenance, candlesLoading, candles, timeframe, symbol, exchange, candleProvenance]);

  // Automatically record every valid Overall Pair Signal snapshot. The server
  // stores the original immutable analysis; duplicates resolve by fingerprint.
  useEffect(() => {
    if (!signal || !signal.valid || !topDown || candlesLoading) return;
    const source = signal.dataStatus === 'LIVE' || signal.dataStatus === 'DEMO' ? signal.dataStatus : null;
    if (!source || !candles || candles.length < 20) return;
    const payload = {
      symbol,
      exchange: exchange || null,
      timeframe,
      dataSource: source,
      isLive: source === 'LIVE',
      analyzedAt: Date.now(),
      signal,
      candles,
      topDownCandles: topDown,
    };
    const lastCandle = candles[candles.length - 1];
    const fp = [symbol, timeframe, source, lastCandle?.time, signal.signal, signal.confidence, JSON.stringify(signal.levels || {})].join('|');
    if (lastLearningFingerprint.current === fp) return;
    lastLearningFingerprint.current = fp;
    let alive = true;
    setLearningRecordStatus('recording');
    setLearningRecordError(null);
    recordLearningSignal(payload)
      .then((res) => {
        if (!alive) return;
        setLearningRecordStatus('recorded');
        setLearningSignalId(res.signal?.id || null);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLearningRecordStatus('error');
        setLearningRecordError(err instanceof Error ? err.message : 'Signal was not recorded.');
      });
    return () => {
      alive = false;
    };
  }, [signal, topDown, candles, candlesLoading, symbol, timeframe, exchange]);

  const reload = useCallback(() => {
    setTick((t) => t + 1);
    reloadCandles();
  }, [reloadCandles]);

  return {
    signal,
    loading: !topDown || candlesLoading,
    error,
    reload,
    learningRecordStatus,
    learningSignalId,
    learningRecordError,
  };
}
