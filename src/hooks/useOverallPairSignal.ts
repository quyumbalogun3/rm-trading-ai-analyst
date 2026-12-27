// Shared data loader for RM OVERALL PAIR SIGNAL.
// Loads the selected pair's candles for every timeframe (M1..W1) from the same
// /api/market/candles endpoint the chart uses, then runs the overall engine on
// the current timeframe series + all 8 timeframe series. Recomputes whenever
// the pair, exchange, timeframe, market data or reload tick changes.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../state/AppContext';
import { loadCandles } from '../api/marketCache';
import { STRATEGIES } from '../engine/strategies/registry';
import { analyzeOverallPairSignal, type OverallPairSignal } from '../engine/overallSignal';
import type { Candle, TimeframeId } from '../engine/types';

export const OVERALL_TF_ORDER: TimeframeId[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1', 'W1'];

interface TfState {
  key: string;
  data: Partial<Record<TimeframeId, Candle[]>>;
  done: boolean;
}

export interface OverallPairSignalState {
  signal: OverallPairSignal | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export function useOverallPairSignal(): OverallPairSignalState {
  const {
    symbol,
    exchange,
    timeframe,
    candles,
    candlesLoading,
    status,
    reloadCandles,
  } = useApp();
  const [tick, setTick] = useState(0);
  const key = `${symbol}|${exchange || ''}`;
  const [tfState, setTfState] = useState<TfState>({ key: '', data: {}, done: false });

  useEffect(() => {
    let alive = true;
    setTfState((prev) => (prev.key === key ? { ...prev, done: false } : { key, data: {}, done: false }));
    const force = tick > 0;
    Promise.allSettled(
      OVERALL_TF_ORDER.map((tf) =>
        loadCandles(symbol, tf, 320, force, exchange).then((payload) => [tf, payload.candles] as const)
      )
    ).then((results) => {
      if (!alive) return;
      const map: Partial<Record<TimeframeId, Candle[]>> = {};
      for (const result of results) {
        if (result.status === 'fulfilled') {
          const [tf, series] = result.value;
          if (series && series.length) map[tf] = series;
        }
      }
      setTfState({ key, data: map, done: true });
    });
    return () => {
      alive = false;
    };
  }, [key, tick, symbol, exchange]);

  const topDown = tfState.key === key && tfState.done ? tfState.data : null;
  const live = Boolean(status?.liveConnected);
  const error =
    topDown && Object.keys(topDown).length === 0
      ? 'Unable to load multi-timeframe candles for this instrument. The overall signal is withheld until data is available.'
      : null;

  const signal = useMemo(() => {
    if (!topDown || candlesLoading) return null;
    try {
      return analyzeOverallPairSignal({
        strategies: STRATEGIES,
        candles,
        timeframe,
        topDown,
        symbol,
        exchange,
        dataSource: live ? 'LIVE' : 'DEMO',
        isLive: live,
      });
    } catch (err) {
      return null;
    }
  }, [topDown, candlesLoading, candles, timeframe, symbol, exchange, live]);

  const reload = useCallback(() => {
    setTick((t) => t + 1);
    reloadCandles();
  }, [reloadCandles]);

  return {
    signal,
    loading: !topDown || candlesLoading,
    error,
    reload,
  };
}
