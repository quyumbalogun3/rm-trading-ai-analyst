// Interactive canvas candlestick chart.
// Features: wheel/pinch zoom, drag-to-pan, crosshair with OHLC tooltip,
// toggleable technical indicators (EMA 20/50/200, SMA 50, VWAP, Bollinger,
// volume), entry / stop-loss / take-profit horizontal levels, BUY / SELL
// markers and support / resistance zones. Renders DEMO candles by default;
// the same component accepts live candles once a provider adapter exists.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Candle, ChartStructure, Direction, MaybeNum, Zone } from '../engine/types';
import { bollinger, ema, rollingVwap } from '../engine/indicators';

export type IndicatorKey = 'ema20' | 'ema50' | 'ema200' | 'sma50' | 'vwap' | 'bollinger' | 'volume';

export interface ChartMarker {
  index: number;
  type: 'buy' | 'sell';
  price: number;
  label?: string;
  color?: string;
  tag?: string;
}

export interface ChartLevels {
  entry?: MaybeNum;
  stopLoss?: MaybeNum;
  takeProfit?: MaybeNum;
  tp1?: MaybeNum;
  tp2?: MaybeNum;
  tp3?: MaybeNum;
  direction?: Direction;
  color?: string;
  tag?: string;
}

/** A colour-tagged trade-level set, used when 5 strategies share one chart. */
export interface ChartLevelSet {
  tag: string;
  color: string;
  levels: ChartLevels;
}

interface Props {
  candles: Candle[];
  digits?: number;
  levels?: ChartLevels | null;
  levelSets?: ChartLevelSet[];
  markers?: ChartMarker[];
  zones?: Zone[];
  structures?: ChartStructure[];
  overlays?: IndicatorKey[];
  height?: number;
  timeframe?: string;
}

const COLORS = {
  up: '#21c99b',
  down: '#ff5d7a',
  grid: 'rgba(120, 150, 190, 0.10)',
  axis: '#7d8fa8',
  text: '#c9d6e8',
  cross: 'rgba(160, 190, 225, 0.45)',
  ema20: '#f2c14e',
  ema50: '#43b7ff',
  ema200: '#b48cff',
  sma50: '#8fa3bd',
  vwap: '#ff9d45',
  bb: '#3d9bff',
  entry: '#f2c14e',
  stop: '#ff5d7a',
  target: '#21c99b',
};

export function defaultOverlays(): IndicatorKey[] {
  return ['ema20', 'ema50', 'volume'];
}

function niceStep(range: number, targetTicks: number): number {
  if (!(range > 0)) return 0.0001;
  const rough = range / Math.max(2, targetTicks);
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  const step = norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10;
  return step * mag;
}

function fmtTime(ms: number, timeframe?: string): string {
  const d = new Date(ms);
  const isDateOnly = timeframe === 'D1' || timeframe === 'W1';
  if (isDateOnly) {
    return d.toLocaleDateString(undefined, { month: 'short', day: '2-digit' });
  }
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });
}

function fmtTickTime(ms: number, timeframe?: string): string {
  const d = new Date(ms);
  if (timeframe === 'D1' || timeframe === 'W1') {
    return d.toLocaleDateString(undefined, { year: '2-digit', month: 'short', day: '2-digit' });
  }
  return `${d.toLocaleDateString(undefined, { month: 'short', day: '2-digit' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

function withAlpha(hex: string, alpha: number): string {
  const raw = (hex ?? '').replace('#', '');
  const n = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (n.length !== 6) return hex;
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return hex;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export default function CandleChart({
  candles,
  digits = 5,
  levels = null,
  levelSets = [],
  markers = [],
  zones = [],
  structures = [],
  overlays = defaultOverlays(),
  height = 460,
  timeframe,
}: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [width, setWidth] = useState(800);
  const [view, setView] = useState<{ count: number; offset: number }>({ count: 90, offset: 0 });
  const [fullscreen, setFullscreen] = useState(false);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ x: number; offset: number; pointers: Map<number, { x: number; y: number }>; pinchDist: number; pinchCount: number }>({
    x: 0,
    offset: 0,
    pointers: new Map(),
    pinchDist: 0,
    pinchCount: 0,
  });

  // Reset the viewport when the series changes identity (pair / timeframe switch).
  const seriesKey = candles.length ? `${candles[0].time}-${candles.length}` : 'empty';
  useEffect(() => {
    setView({ count: Math.min(90, Math.max(20, candles.length)), offset: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesKey]);

  // Observe container width for responsive drawing.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setWidth(Math.max(280, e.contentRect.width));
    });
    ro.observe(el);
    setWidth(Math.max(280, el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const overlaySeries = useMemo(() => {
    const set = new Set(overlays);
    const closesArr = candles.map((c) => c.close);
    const needEma = set.has('ema20') || set.has('ema50') || set.has('ema200') || set.has('sma50');
    const out: {
      ema20?: MaybeNum[];
      ema50?: MaybeNum[];
      ema200?: MaybeNum[];
      sma50?: MaybeNum[];
      vwap?: MaybeNum[];
      bb?: { upper: MaybeNum[]; middle: MaybeNum[]; lower: MaybeNum[] };
    } = {};
    if (needEma) {
      if (set.has('ema20')) out.ema20 = ema(closesArr, 20);
      if (set.has('ema50')) out.ema50 = ema(closesArr, 50);
      if (set.has('ema200')) out.ema200 = ema(closesArr, 200);
      if (set.has('sma50')) {
        const n = closesArr.length;
        const arr: MaybeNum[] = new Array(n).fill(null);
        let sum = 0;
        for (let i = 0; i < n; i += 1) {
          sum += closesArr[i];
          if (i >= 50) sum -= closesArr[i - 50];
          if (i >= 49) arr[i] = sum / 50;
        }
        out.sma50 = arr;
      }
    }
    if (set.has('vwap')) out.vwap = rollingVwap(candles, 20);
    if (set.has('bollinger')) {
      const bb = bollinger(closesArr, 20, 2);
      out.bb = { upper: bb.upper, middle: bb.middle, lower: bb.lower };
    }
    return out;
  }, [candles, overlays]);

  // Clamp the viewport if the series shrinks.
  useEffect(() => {
    setView((v) => {
      const maxCount = Math.max(20, candles.length);
      const count = Math.min(Math.max(20, v.count), maxCount);
      const maxOffset = Math.max(0, candles.length - count);
      const offset = Math.min(Math.max(0, v.offset), maxOffset);
      if (count === v.count && offset === v.offset) return v;
      return { count, offset };
    });
  }, [candles.length]);

  const layout = useMemo(() => {
    const axisW = 66;
    const axisH = 24;
    const padL = 8;
    const padT = 10;
    const plotW = Math.max(60, width - axisW - padL);
    const plotH = Math.max(80, height - axisH - padT);
    const showVol = overlays.includes('volume');
    const volH = showVol ? Math.round(plotH * 0.16) : 0;
    return { axisW, axisH, padL, padT, plotW, plotH, volH, priceH: plotH - volH };
  }, [width, height, overlays]);

  const zoomAt = useCallback(
    (factor: number, fracX: number | null) => {
      setView((v) => {
        const n = candles.length;
        if (n < 2) return v;
        const anchor = Math.min(1, Math.max(0, fracX ?? 1));
        const lastIdx = n - 1 - v.offset;
        const idxUnder = lastIdx - (1 - anchor) * (v.count - 1);
        const nextCount = Math.round(Math.min(Math.max(20, Math.min(n, v.count * factor)), n));
        const nextLast = idxUnder + (1 - anchor) * (nextCount - 1);
        const nextOffset = Math.round(n - 1 - nextLast);
        return {
          count: nextCount,
          offset: Math.min(Math.max(0, nextOffset), Math.max(0, n - nextCount)),
        };
      });
    },
    [candles.length]
  );

  // ----------------------------- drawing ---------------------------------
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const { axisW, padL, padT, plotW, plotH, volH, priceH } = layout;
    const priceTop = padT;
    const priceBottom = padT + priceH;
    const volTop = priceBottom;
    const volBottom = padT + plotH;

    // Panel background
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#081222');
    bg.addColorStop(1, '#060d19');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const n = candles.length;
    if (n === 0) {
      ctx.fillStyle = COLORS.axis;
      ctx.font = '13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('No candles available', padL + plotW / 2, padT + plotH / 2);
      return;
    }

    const count = Math.min(Math.max(20, view.count), n);
    const end = n - Math.min(Math.max(0, view.offset), Math.max(0, n - count));
    const start = Math.max(0, end - count);
    const visible = candles.slice(start, end);
    const m = visible.length;
    const barW = plotW / Math.max(1, m);
    const bodyW = Math.max(1, Math.min(18, barW * 0.64));

    // price range
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of visible) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
    }
    const addSeriesToRange = (arr: MaybeNum[] | undefined) => {
      if (!arr) return;
      for (let i = start; i < end; i += 1) {
        const v = arr[i];
        if (v !== null && Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    };
    if (overlays.includes('ema20')) addSeriesToRange(overlaySeries.ema20);
    if (overlays.includes('ema50')) addSeriesToRange(overlaySeries.ema50);
    if (overlays.includes('ema200')) addSeriesToRange(overlaySeries.ema200);
    if (overlays.includes('sma50')) addSeriesToRange(overlaySeries.sma50);
    if (overlays.includes('vwap')) addSeriesToRange(overlaySeries.vwap);
    if (overlays.includes('bollinger') && overlaySeries.bb) {
      addSeriesToRange(overlaySeries.bb.upper);
      addSeriesToRange(overlaySeries.bb.lower);
    }
    const levelKeys: (keyof ChartLevels)[] = ['entry', 'stopLoss', 'takeProfit', 'tp1', 'tp2', 'tp3'];
    for (const k of levelKeys) {
      const v = levels?.[k];
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    for (const set of levelSets) {
      for (const k of levelKeys) {
        const v = set.levels[k];
        if (typeof v === 'number' && Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    }
    for (const s of structures) {
      if (s.endIndex < start || s.startIndex >= end) continue;
      if (Number.isFinite(s.low) && s.low < lo) lo = s.low;
      if (Number.isFinite(s.high) && s.high > hi) hi = s.high;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
      lo = 0;
      hi = 1;
    }
    if (hi === lo) {
      const pad = Math.max(Math.abs(hi) * 0.002, 1e-6);
      hi += pad;
      lo -= pad;
    }
    const padRange = (hi - lo) * 0.08;
    lo -= padRange;
    hi += padRange;

    const xOf = (globalIndex: number) => padL + (globalIndex - start + 0.5) * barW;
    const yOf = (price: number) => priceTop + ((hi - price) / (hi - lo)) * priceH;

    // Simple label collision avoidance: nudge a label (and its chip) vertically
    // until it does not overlap one already placed, so five strategies sharing
    // one chart stay readable instead of stacking text on top of each other.
    const placedLabels: { x: number; y: number; w: number; h: number }[] = [];
    const placeLabel = (x: number, y: number, w: number, h: number): number => {
      const hits = (cy: number) =>
        placedLabels.some((p) => !(x + w < p.x || x > p.x + p.w || cy + h / 2 < p.y || cy - h / 2 > p.y + p.h));
      for (let step = 0; step <= 16; step += 1) {
        for (const cand of step === 0 ? [y] : [y - step * 15, y + step * 15]) {
          const cy = Math.min(priceBottom - h / 2 - 1, Math.max(priceTop + h / 2 + 1, cand));
          if (!hits(cy)) {
            placedLabels.push({ x, y: cy - h / 2, w, h });
            return cy;
          }
        }
      }
      placedLabels.push({ x, y: y - h / 2, w, h });
      return y;
    };
    // Strict variant for long structure/zone labels: skip the label instead of
    // stacking it on top of another one. Boxes and price scales stay readable.
    const placeLabelStrict = (x: number, y: number, w: number, h: number): number | null => {
      const hits = (cy: number) =>
        placedLabels.some((p) => !(x + w < p.x || x > p.x + p.w || cy + h / 2 < p.y || cy - h / 2 > p.y + p.h));
      for (let step = 0; step <= 20; step += 1) {
        for (const cand of step === 0 ? [y] : [y - step * 14, y + step * 14]) {
          const cy = Math.min(priceBottom - h / 2 - 1, Math.max(priceTop + h / 2 + 1, cand));
          if (!hits(cy)) {
            placedLabels.push({ x, y: cy - h / 2, w, h });
            return cy;
          }
        }
      }
      return null;
    };

    // ---- price grid + axis labels
    const step = niceStep(hi - lo, Math.max(4, Math.round(priceH / 52)));
    const firstTick = Math.ceil(lo / step) * step;
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let p = firstTick; p <= hi + 1e-9; p += step) {
      const y = yOf(p);
      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, Math.round(y) + 0.5);
      ctx.lineTo(padL + plotW, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillStyle = COLORS.axis;
      ctx.fillText(p.toFixed(Math.max(2, Math.min(digits, 6))), padL + plotW + 8, y);
    }

    // ---- time grid + axis labels
    const every = Math.max(1, Math.round(84 / barW));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let k = 0; k < m; k += 1) {
      const gi = start + k;
      const c = candles[gi];
      if (k % every === 0 || k === m - 1) {
        const x = xOf(gi);
        if (x > padL + 24 && x < padL + plotW - 24) {
          ctx.strokeStyle = COLORS.grid;
          ctx.beginPath();
          ctx.moveTo(Math.round(x) + 0.5, priceTop);
          ctx.lineTo(Math.round(x) + 0.5, volBottom);
          ctx.stroke();
          ctx.fillStyle = COLORS.axis;
          ctx.fillText(fmtTime(c.time, timeframe), x, volBottom + 5);
        }
      }
    }

    // ---- support / resistance zones
    if (zones.length) {
      for (const z of zones) {
        if (z.high < lo || z.low > hi) continue;
        const yTop = yOf(z.high);
        const yBot = yOf(z.low);
        const isSupport = z.kind === 'support';
        const zc = z.color;
        ctx.fillStyle = zc ? withAlpha(zc, 0.08) : isSupport ? 'rgba(33, 201, 155, 0.09)' : 'rgba(255, 93, 122, 0.09)';
        ctx.fillRect(padL, yTop, plotW, Math.max(1.5, yBot - yTop));
        ctx.strokeStyle = zc ? withAlpha(zc, 0.35) : isSupport ? 'rgba(33, 201, 155, 0.35)' : 'rgba(255, 93, 122, 0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, yTop + 0.5);
        ctx.lineTo(padL + plotW, yTop + 0.5);
        ctx.moveTo(padL, yBot - 0.5);
        ctx.lineTo(padL + plotW, yBot - 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        // compact label
        const mid = (z.high + z.low) / 2;
        const priceTxt = mid.toFixed(Math.max(2, Math.min(digits, 5)));
        ctx.fillStyle = isSupport ? 'rgba(120, 235, 205, 0.92)' : 'rgba(255, 150, 170, 0.92)';
        ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const label = `${z.tag ? `${z.tag} ` : ''}${isSupport ? 'Support' : 'Resistance'} ${priceTxt}`;
        const tw = ctx.measureText(label).width;
        const ly = placeLabel(padL + 6, yTop, tw + 8, 14);
        ctx.fillStyle = zc ? withAlpha(zc, 0.16) : isSupport ? 'rgba(8, 32, 28, 0.85)' : 'rgba(40, 12, 20, 0.85)';
        ctx.fillRect(padL + 6, ly - 7, tw + 8, 14);
        ctx.fillStyle = zc ?? (isSupport ? 'rgba(120, 235, 205, 0.95)' : 'rgba(255, 150, 170, 0.95)');
        ctx.fillText(label, padL + 10, ly);
      }
    }

    // ---- strategy structures: boxes (zones, order blocks, FVG)
    const structureColor = (s: ChartStructure): { fill: string; stroke: string; text: string } => {
      if (s.color) return { fill: withAlpha(s.color, 0.12), stroke: withAlpha(s.color, 0.6), text: s.color };
      const bias = s.bias ?? 'neutral';
      if (s.kind === 'supply') return { fill: 'rgba(255, 93, 122, 0.10)', stroke: 'rgba(255, 93, 122, 0.55)', text: '#ffa0b3' };
      if (s.kind === 'demand') return { fill: 'rgba(33, 201, 155, 0.10)', stroke: 'rgba(33, 201, 155, 0.55)', text: '#7ff0cd' };
      if (s.kind === 'order_block') {
        return bias === 'bullish'
          ? { fill: 'rgba(98, 179, 255, 0.12)', stroke: 'rgba(98, 179, 255, 0.6)', text: '#a9d5ff' }
          : { fill: 'rgba(255, 166, 87, 0.12)', stroke: 'rgba(255, 166, 87, 0.6)', text: '#ffc698' };
      }
      if (s.kind === 'fvg') {
        return bias === 'bullish'
          ? { fill: 'rgba(180, 140, 255, 0.10)', stroke: 'rgba(180, 140, 255, 0.55)', text: '#d3bcff' }
          : { fill: 'rgba(255, 120, 190, 0.10)', stroke: 'rgba(255, 120, 190, 0.55)', text: '#ffb3d8' };
      }
      return { fill: 'rgba(242, 193, 78, 0.10)', stroke: 'rgba(242, 193, 78, 0.55)', text: '#f2d489' };
    };
    const visibleStructures = structures.filter((s) => s.endIndex >= start && s.startIndex < end);
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, priceTop, plotW, priceH);
    ctx.clip();
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const s of visibleStructures) {
      if (s.kind === 'bos' || s.kind === 'choch' || s.kind === 'liquidity_sweep') continue;
      const x1 = Math.max(padL, xOf(Math.max(start, s.startIndex)) - barW / 2);
      const x2 = Math.min(padL + plotW, xOf(Math.min(end - 1, s.endIndex)) + barW / 2);
      if (x2 <= x1) continue;
      const yTop = yOf(s.high);
      const yBot = yOf(s.low);
      const col = structureColor(s);
      ctx.fillStyle = col.fill;
      ctx.fillRect(x1, yTop, x2 - x1, Math.max(1.5, yBot - yTop));
      ctx.strokeStyle = col.stroke;
      ctx.lineWidth = 1;
      ctx.setLineDash(s.kind === 'fvg' ? [3, 3] : []);
      ctx.strokeRect(x1 + 0.5, yTop + 0.5, Math.max(1, x2 - x1 - 1), Math.max(1, yBot - yTop - 1));
      ctx.setLineDash([]);
      if (x2 - x1 > 38) {
        const tf = s.timeframe ? ` ${s.timeframe}` : '';
        const p2 = Math.max(2, Math.min(digits, 5));
        const lo = s.low.toFixed(p2);
        const hi = s.high.toFixed(p2);
        const dir = s.bias === 'bullish' ? 'Bullish' : s.bias === 'bearish' ? 'Bearish' : '';
        const kindLabel =
          s.kind === 'fvg'
            ? `${dir} FVG`
            : s.kind === 'order_block'
              ? `${s.bias === 'bullish' ? 'Bull ' : 'Bear '}OB`
              : s.kind === 'supply'
                ? 'Supply zone'
                : s.kind === 'demand'
                  ? 'Demand zone'
                  : s.kind === 'bos'
                    ? `BOS ${s.bias === 'bullish' ? '↑' : '↓'}`
                    : s.kind === 'choch'
                      ? `CHOCH ${s.bias === 'bullish' ? '↑' : '↓'}`
                      : s.label;
        const isZone = s.kind === 'fvg' || s.kind === 'supply' || s.kind === 'demand' || s.kind === 'order_block';
        const origin = s.tag ? `${s.tag} ` : s.strategy ? `${s.strategy} · ` : '';
        const label = isZone
          ? `${kindLabel} ${lo}–${hi}${tf} · ${origin}`.trim()
          : `${kindLabel}${tf}${origin ? ` · ${origin.trim()}` : ''}`;
        const tw = ctx.measureText(label).width;
        const lx = Math.max(padL + 2, Math.min(x1 + 4, padL + plotW - tw - 8));
        const ly = placeLabelStrict(lx, yTop + 8, tw + 6, 13);
        if (ly === null) continue;
        ctx.fillStyle = 'rgba(6, 14, 27, 0.82)';
        ctx.fillRect(lx - 1, ly - 7, tw + 6, 13);
        ctx.fillStyle = col.text;
        ctx.fillText(label, lx + 2, ly);
      }
    }
    ctx.restore();

    // ---- bollinger fill
    if (overlays.includes('bollinger') && overlaySeries.bb) {
      const bb = overlaySeries.bb;
      ctx.beginPath();
      let started = false;
      for (let gi = start; gi < end; gi += 1) {
        const v = bb.upper[gi];
        if (v === null) continue;
        const x = xOf(gi);
        const y = yOf(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      for (let gi = end - 1; gi >= start; gi -= 1) {
        const v = bb.lower[gi];
        if (v === null) continue;
        ctx.lineTo(xOf(gi), yOf(v));
      }
      if (started) {
        ctx.closePath();
        ctx.fillStyle = 'rgba(61, 155, 255, 0.07)';
        ctx.fill();
      }
    }

    // ---- volume bars
    if (overlays.includes('volume') && volH > 0) {
      let maxVol = 0;
      for (const c of visible) if (c.volume > maxVol) maxVol = c.volume;
      if (maxVol > 0) {
        ctx.fillStyle = 'rgba(120, 150, 190, 0.10)';
        ctx.fillRect(padL, volTop, plotW, 1);
        for (let k = 0; k < m; k += 1) {
          const c = visible[k];
          const h = Math.max(1, (c.volume / maxVol) * (volH - 6));
          const x = padL + (k + 0.5) * barW;
          const up = c.close >= c.open;
          ctx.fillStyle = up ? 'rgba(33, 201, 155, 0.35)' : 'rgba(255, 93, 122, 0.35)';
          ctx.fillRect(x - bodyW / 2, volBottom - h, bodyW, h);
        }
      }
    }

    // ---- candles
    for (let k = 0; k < m; k += 1) {
      const gi = start + k;
      const c = candles[gi];
      const up = c.close >= c.open;
      const col = up ? COLORS.up : COLORS.down;
      const x = xOf(gi);
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1, Math.min(1.6, barW * 0.12));
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, yOf(c.high));
      ctx.lineTo(Math.round(x) + 0.5, yOf(c.low));
      ctx.stroke();
      const yO = yOf(c.open);
      const yC = yOf(c.close);
      const top = Math.min(yO, yC);
      const hBody = Math.max(1, Math.abs(yC - yO));
      ctx.fillStyle = col;
      ctx.fillRect(x - bodyW / 2, top, bodyW, hBody);
    }

    // ---- overlay line helper
    const drawLine = (arr: MaybeNum[] | undefined, color: string, lineWidth = 1.6, dash?: number[]) => {
      if (!arr) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath();
      let started = false;
      for (let gi = start; gi < end; gi += 1) {
        const v = arr[gi];
        if (v === null || !Number.isFinite(v)) {
          started = false;
          continue;
        }
        const x = xOf(gi);
        const y = yOf(v);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    };

    if (overlays.includes('bollinger') && overlaySeries.bb) {
      drawLine(overlaySeries.bb.upper, 'rgba(61, 155, 255, 0.55)', 1, [3, 3]);
      drawLine(overlaySeries.bb.middle, 'rgba(61, 155, 255, 0.45)', 1, [3, 3]);
      drawLine(overlaySeries.bb.lower, 'rgba(61, 155, 255, 0.55)', 1, [3, 3]);
    }
    if (overlays.includes('ema200')) drawLine(overlaySeries.ema200, COLORS.ema200, 1.8);
    if (overlays.includes('sma50')) drawLine(overlaySeries.sma50, COLORS.sma50, 1.5);
    if (overlays.includes('ema50')) drawLine(overlaySeries.ema50, COLORS.ema50, 1.7);
    if (overlays.includes('ema20')) drawLine(overlaySeries.ema20, COLORS.ema20, 1.6);
    if (overlays.includes('vwap')) drawLine(overlaySeries.vwap, COLORS.vwap, 1.5, [6, 4]);

    // ---- BOS / CHOCH / liquidity sweep lines
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, priceTop, plotW, priceH);
    ctx.clip();
    ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const s of visibleStructures) {
      if (s.kind !== 'bos' && s.kind !== 'choch' && s.kind !== 'liquidity_sweep') continue;
      const x1 = Math.max(padL, xOf(Math.max(start, s.startIndex + 1)));
      const x2 = Math.min(padL + plotW, xOf(Math.min(end - 1, s.endIndex)));
      if (x2 <= x1) continue;
      const y = Math.min(priceBottom - 1, Math.max(priceTop + 1, yOf(s.low)));
      const bullish = s.bias === 'bullish';
      const col = s.color
        ? withAlpha(s.color, 0.9)
        : s.kind === 'liquidity_sweep'
          ? 'rgba(255, 166, 87, 0.85)'
          : s.kind === 'choch'
            ? 'rgba(242, 193, 78, 0.9)'
            : bullish
              ? COLORS.up
              : COLORS.down;
      ctx.strokeStyle = col;
      ctx.lineWidth = s.kind === 'liquidity_sweep' ? 1 : 1.3;
      ctx.setLineDash(s.kind === 'liquidity_sweep' ? [2, 3] : s.kind === 'choch' ? [6, 3] : []);
      ctx.beginPath();
      ctx.moveTo(Math.round(x1) + 0.5, Math.round(y) + 0.5);
      ctx.lineTo(Math.round(x2) + 0.5, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = s.label;
      const tw = ctx.measureText(label).width;
      const lx = Math.min(x2 - tw - 4, x1 + 4);
      const ly = placeLabel(lx - 2, Math.max(priceTop + 7, y - 8), tw + 6, 13);
      ctx.fillStyle = 'rgba(6, 14, 26, 0.86)';
      ctx.fillRect(lx - 2, ly - 6.5, tw + 6, 13);
      ctx.fillStyle = col;
      ctx.fillText(label, lx + 1, ly);
    }
    ctx.restore();

    // ---- horizontal trade levels
    const drawLevel = (value: MaybeNum | undefined, color: string, label: string, dash: number[], axisChip = true) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) return;
      const y = Math.min(priceBottom - 1, Math.max(priceTop + 1, yOf(value)));
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.3;
      ctx.setLineDash(dash);
      ctx.beginPath();
      ctx.moveTo(padL, Math.round(y) + 0.5);
      ctx.lineTo(padL + plotW, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      // left tag (nudged away from labels already drawn)
      ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      const txt = `${label} ${value.toFixed(Math.max(2, Math.min(digits, 6)))}`;
      const tw = ctx.measureText(txt).width;
      const ly = placeLabel(padL + 2, y - 9.5, tw + 10, 15);
      ctx.fillStyle = color;
      ctx.fillRect(padL + 2, ly - 7.5, tw + 10, 15);
      ctx.fillStyle = '#04101f';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, padL + 7, ly);
      if (!axisChip) return;
      // right axis price chip
      ctx.fillStyle = color;
      ctx.fillRect(padL + plotW + 2, y - 9, axisW - 6, 18);
      ctx.fillStyle = '#04101f';
      ctx.fillText(value.toFixed(Math.max(2, Math.min(digits, 6))), padL + plotW + 7, y);
    };
    const hasTpScale = typeof levels?.tp1 === 'number' || typeof levels?.tp2 === 'number' || typeof levels?.tp3 === 'number';
    if (hasTpScale) {
      drawLevel(levels?.tp3, 'rgba(33, 201, 155, 0.85)', 'TP3', [4, 4]);
      drawLevel(levels?.tp2, COLORS.target, 'TP2', [5, 4]);
      drawLevel(levels?.tp1, 'rgba(33, 201, 155, 0.65)', 'TP1', [6, 4]);
    } else {
      drawLevel(levels?.takeProfit, COLORS.target, 'TP', [5, 4]);
    }
    drawLevel(levels?.entry, COLORS.entry, 'ENTRY', [7, 3]);
    drawLevel(levels?.stopLoss, COLORS.stop, 'SL', [5, 4]);
    // ---- combined view: one colour-coded level set per strategy slot
    for (const set of levelSets) {
      const c = set.color;
      const L = set.levels;
      drawLevel(L.tp3, withAlpha(c, 0.6), `${set.tag} TP3`, [2, 4], false);
      drawLevel(L.tp2, withAlpha(c, 0.7), `${set.tag} TP2`, [3, 4], false);
      drawLevel(L.tp1, withAlpha(c, 0.65), `${set.tag} TP1`, [4, 4], false);
      drawLevel(L.entry, c, `${set.tag} ENTRY`, [8, 3], false);
      drawLevel(L.stopLoss, withAlpha(c, 0.7), `${set.tag} SL`, [5, 4], false);
    }

    // ---- BUY / SELL markers
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const mk of markers) {
      if (mk.index < start || mk.index >= end) continue;
      const x = xOf(mk.index);
      const c = candles[mk.index];
      const isBuy = mk.type === 'buy';
      const baseY = isBuy ? yOf(c.low) + 14 : yOf(c.high) - 14;
      const dir = isBuy ? -1 : 1; // triangle points toward the candle
      const mkCol = mk.color ?? (isBuy ? COLORS.up : COLORS.down);
      ctx.fillStyle = mkCol;
      ctx.beginPath();
      ctx.moveTo(x, baseY + dir * 8);
      ctx.lineTo(x - 5, baseY);
      ctx.lineTo(x + 5, baseY);
      ctx.closePath();
      ctx.fill();
      const label = mk.label ?? (isBuy ? 'BUY' : 'SELL');
      const tw = ctx.measureText(label).width;
      const ly = placeLabel(x - tw / 2 - 4, isBuy ? baseY + 14 : baseY - 14, tw + 8, 14);
      ctx.fillStyle = mk.color ? withAlpha(mk.color, 0.22) : isBuy ? 'rgba(12, 48, 40, 0.9)' : 'rgba(54, 16, 26, 0.9)';
      ctx.fillRect(x - tw / 2 - 4, ly - 7, tw + 8, 14);
      ctx.fillStyle = mk.color ?? (isBuy ? '#7ff0cd' : '#ff9bb0');
      ctx.textAlign = 'center';
      ctx.fillText(label, x, ly);
    }

    // ---- last price line + axis chip
    const lastCandle = candles[n - 1];
    if (lastCandle && end === n) {
      const y = Math.min(priceBottom - 1, Math.max(priceTop + 1, yOf(lastCandle.close)));
      ctx.strokeStyle = 'rgba(200, 220, 245, 0.35)';
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, Math.round(y) + 0.5);
      ctx.lineTo(padL + plotW, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      const up = lastCandle.close >= lastCandle.open;
      ctx.fillStyle = up ? COLORS.up : COLORS.down;
      ctx.fillRect(padL + plotW + 2, y - 9, axisW - 6, 18);
      ctx.fillStyle = '#04101f';
      ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(lastCandle.close.toFixed(Math.max(2, Math.min(digits, 6))), padL + plotW + 7, y);
    }

    // ---- crosshair + tooltip
    if (hover && hover.x > padL && hover.x < padL + plotW && hover.y > priceTop && hover.y < volBottom) {
      const k = Math.min(m - 1, Math.max(0, Math.floor((hover.x - padL) / barW)));
      const gi = start + k;
      const c = candles[gi];
      const cx = xOf(gi);
      ctx.strokeStyle = COLORS.cross;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(cx) + 0.5, priceTop);
      ctx.lineTo(Math.round(cx) + 0.5, volBottom);
      ctx.moveTo(padL, Math.round(hover.y) + 0.5);
      ctx.lineTo(padL + plotW, Math.round(hover.y) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
      const hoverPrice = hi - ((hover.y - priceTop) / priceH) * (hi - lo);
      ctx.fillStyle = '#1b2b45';
      ctx.fillRect(padL + plotW + 2, hover.y - 9, axisW - 6, 18);
      ctx.fillStyle = '#dbe7f7';
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(hoverPrice.toFixed(Math.max(2, Math.min(digits, 6))), padL + plotW + 6, hover.y);

      // tooltip
      const lines = [
        fmtTickTime(c.time, timeframe),
        `O ${c.open.toFixed(digits)}`,
        `H ${c.high.toFixed(digits)}`,
        `L ${c.low.toFixed(digits)}`,
        `C ${c.close.toFixed(digits)}`,
        `Vol ${Math.round(c.volume).toLocaleString()}`,
      ];
      ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const tw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16;
      const th = lines.length * 15 + 10;
      const tx = cx + 12 + tw > padL + plotW ? cx - tw - 12 : cx + 12;
      const ty = Math.min(priceTop + 4 + th, Math.max(priceTop + 4, hover.y - th / 2));
      ctx.fillStyle = 'rgba(8, 17, 31, 0.94)';
      ctx.strokeStyle = 'rgba(242, 193, 78, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(tx, ty, tw, th, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#f2d489';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      lines.forEach((l, i) => {
        ctx.fillStyle = i === 0 ? '#f2d489' : '#c9d6e8';
        ctx.fillText(l, tx + 8, ty + 6 + i * 15);
      });
    }
  }, [candles, width, height, layout, view, overlays, overlaySeries, levels, levelSets, markers, zones, structures, hover, digits, timeframe]);

  // ----------------------------- events ----------------------------------
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = wrapRef.current?.getBoundingClientRect();
    const frac = rect ? (e.clientX - rect.left - layout.padL) / layout.plotW : 1;
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    zoomAt(factor, frac);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const d = dragRef.current;
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (d.pointers.size === 1) {
      d.x = e.clientX;
      d.offset = view.offset;
    } else if (d.pointers.size === 2) {
      const pts = [...d.pointers.values()];
      d.pinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      d.pinchCount = view.count;
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (rect) setHover({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    const d = dragRef.current;
    if (!d.pointers.has(e.pointerId)) return;
    d.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (d.pointers.size === 1) {
      const dx = e.clientX - d.x;
      const barW = layout.plotW / Math.max(1, view.count);
      const bars = Math.round(dx / Math.max(1, barW));
      const maxOffset = Math.max(0, candles.length - view.count);
      // direct absolute panning from drag start (more stable than incremental deltas)
      setView((v) => {
        const off = Math.min(Math.max(0, d.offset + bars), maxOffset);
        return off === v.offset ? v : { ...v, offset: off };
      });
    } else if (d.pointers.size === 2 && d.pinchDist > 0) {
      const pts = [...d.pointers.values()];
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const ratio = dist / d.pinchDist;
      setView((v) => {
        const nextCount = Math.round(
          Math.min(Math.max(20, Math.min(candles.length, d.pinchCount / Math.max(0.2, ratio))), Math.max(20, candles.length))
        );
        const maxOffset = Math.max(0, candles.length - nextCount);
        return { count: nextCount, offset: Math.min(v.offset, maxOffset) };
      });
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    d.pointers.delete(e.pointerId);
    if (d.pointers.size < 2) d.pinchDist = 0;
  };

  const onDoubleClick = () => setView({ count: Math.min(90, Math.max(20, candles.length)), offset: 0 });

  const zoomIn = () => zoomAt(0.8, 1);
  const zoomOut = () => zoomAt(1.25, 1);
  const resetView = () => setView({ count: Math.min(90, Math.max(20, candles.length)), offset: 0 });
  const canPan = candles.length > view.count;
  const startIdx = Math.max(0, candles.length - view.offset - view.count);

  return (
    <div className={`chart-shell ${fullscreen ? 'fullscreen' : ''}`}>
      <div
        ref={wrapRef}
        className="chart-canvas-wrap"
        style={{ height: fullscreen ? '100%' : height }}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      >
        <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'crosshair' }} aria-label="Candlestick chart" />
        <div className="chart-zoombar" role="group" aria-label="Chart zoom controls" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <button type="button" className="chart-zbtn" onClick={zoomIn} title="Zoom in" aria-label="Zoom in">+</button>
          <button type="button" className="chart-zbtn" onClick={zoomOut} title="Zoom out" aria-label="Zoom out">−</button>
          <button type="button" className="chart-zbtn" onClick={resetView} title="Reset view" aria-label="Reset view">⟲</button>
          <button type="button" className="chart-zbtn chart-fs-btn" onClick={() => setFullscreen((v) => !v)} title={fullscreen ? 'Exit full screen' : 'Full screen'} aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}>{fullscreen ? '⤡' : '⤢'}</button>
        </div>
        <div className="chart-hint">Scroll / pinch to zoom · drag to pan · double-tap to reset</div>
      </div>
      <div className="chart-foot">
        <span>
          Bars {startIdx + 1}–{Math.min(candles.length, startIdx + view.count)} of {candles.length}
        </span>
        <div className="chart-legend">
          {overlays.includes('ema20') && <span><i style={{ background: COLORS.ema20 }} />EMA 20</span>}
          {overlays.includes('ema50') && <span><i style={{ background: COLORS.ema50 }} />EMA 50</span>}
          {overlays.includes('ema200') && <span><i style={{ background: COLORS.ema200 }} />EMA 200</span>}
          {overlays.includes('sma50') && <span><i style={{ background: COLORS.sma50 }} />SMA 50</span>}
          {overlays.includes('vwap') && <span><i style={{ background: COLORS.vwap }} />VWAP(20)</span>}
          {overlays.includes('bollinger') && <span><i style={{ background: COLORS.bb }} />Bollinger(20,2)</span>}
          {overlays.includes('volume') && <span><i style={{ background: '#2a5f86' }} />Volume</span>}
        </div>
        <span className="chart-pan-state">{canPan ? 'Panned view active' : 'All bars in view'}</span>
      </div>
    </div>
  );
}
