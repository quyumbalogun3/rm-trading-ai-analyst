// Reusable chart drawing controls and drawing-origin details.
// Only hides/shows drawings that were actually detected by the selected
// strategy (or Combine 5 slots). It never creates drawings.

import type { ReactNode } from 'react';
import {
  DRAWING_CONTROLS,
  DRAWING_KEYS,
  allDrawingsVisible,
  structureLegendLabel,
  type DrawingKey,
  type DrawingVisibility,
} from '../engine/annotations';
import type { ChartStructure, Zone } from '../engine/types';

export function emptyDrawingsVisible(): DrawingVisibility {
  const out = {} as DrawingVisibility;
  for (const k of DRAWING_KEYS) out[k] = false;
  return out;
}

export function DrawingControls({
  visibility,
  onChange,
  title = 'Drawing layers',
  description,
  variant = 'default',
  titleId,
}: {
  visibility: DrawingVisibility;
  onChange: (next: DrawingVisibility) => void;
  title?: string;
  description?: string;
  variant?: 'default' | 'prominent';
  titleId?: string;
}) {
  const allOn = DRAWING_KEYS.every((k) => visibility[k]);
  const allOff = DRAWING_KEYS.every((k) => !visibility[k]);
  return (
    <div
      className={`drawing-controls-wrap${variant === 'prominent' ? ' drawing-controls-prominent' : ''}`}
      data-testid="drawing-controls"
    >
      <div className="drawing-controls-head">
        <div className="drawing-controls-heading">
          <span className="control-label drawing-controls-title" id={titleId}>
            {title}
          </span>
          {description && <p className="drawing-controls-explainer">{description}</p>}
        </div>
        <div className="row drawing-controls-all" style={{ gap: 6 }}>
          <button
            type="button"
            className="drawing-mini-btn"
            data-testid="drawings-all-on"
            aria-pressed={allOn}
            onClick={() => onChange(allDrawingsVisible())}
          >
            All ON
          </button>
          <button
            type="button"
            className="drawing-mini-btn"
            data-testid="drawings-all-off"
            aria-pressed={allOff}
            onClick={() => onChange(emptyDrawingsVisible())}
          >
            All OFF
          </button>
        </div>
      </div>
      <div className="drawing-controls" role="group" aria-label="Chart drawing visibility">
        {DRAWING_CONTROLS.map((c) => {
          const on = visibility[c.key as DrawingKey];
          return (
            <button
              key={c.key}
              type="button"
              className={`drawing-toggle ${on ? 'on' : 'off'}`}
              data-testid={`drawing-toggle-${c.key}`}
              aria-pressed={on}
              onClick={() => onChange({ ...visibility, [c.key]: !on })}
            >
              <i style={{ background: c.color }} />
              <span className="drawing-toggle-label">{c.label}</span>
              <span className="drawing-state">{on ? 'ON' : 'OFF'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function fmtPrice(v: number, digits: number): string {
  return Number.isFinite(v) ? v.toFixed(digits) : '—';
}

function tagPrefix(tag: string | undefined, label?: string, id?: string): string {
  if (tag) return tag;
  const m = /^(S[1-5])\b/.exec(label ?? '') ?? /^(S[1-5])-/.exec(id ?? '');
  return m ? m[1] : '';
}

export function DrawingDetails({
  structures,
  zones,
  digits,
  slotStrategy,
  title = 'Drawings shown on this chart',
}: {
  structures: ChartStructure[];
  zones: Zone[];
  digits: number;
  slotStrategy?: (tag: string) => string | undefined;
  title?: string;
}): ReactNode {
  const shown = structures.filter((s) => {
    // S/R levels live in `zones`; avoid duplicating them here.
    return s.kind !== 'support' && s.kind !== 'resistance';
  });
  const hasAny = shown.length > 0 || zones.length > 0;
  return (
    <div className="drawing-detail-panel" data-testid="drawing-details">
      <div className="drawing-detail-title">{title}</div>
      {!hasAny ? (
        <span className="mute small">No drawings are supported by the current analysis for this strategy.</span>
      ) : (
        <div className="drawing-detail-list">
          {shown.map((s) => {
            const tag = tagPrefix(undefined, s.label, s.id);
            const strat = s.strategy ?? (tag ? slotStrategy?.(tag) : undefined);
            const isZone = s.kind === 'fvg' || s.kind === 'supply' || s.kind === 'demand' || s.kind === 'order_block';
            return (
              <span
                className={`drawing-chip${s.color ? ' tagged' : ''}`}
                key={`${s.id}-${s.kind}-${s.low}-${s.high}`}
                data-drawing-kind={s.kind}
                data-drawing-bias={s.bias ?? ''}
                style={s.color ? { borderColor: `${s.color}66` } : undefined}
              >
                {s.color && <i style={{ background: s.color }} />}
                {tag && <strong style={s.color ? { color: s.color } : undefined}>{tag} </strong>}
                <b>{structureLegendLabel(s)}</b>
                {isZone && (
                  <span className="mono">
                    {fmtPrice(s.low, digits)} – {fmtPrice(s.high, digits)}
                  </span>
                )}
                {s.kind === 'liquidity_sweep' && <span className="mono">{fmtPrice(s.low, digits)}</span>}
                {s.timeframe && <span>{s.timeframe}</span>}
                {strat && <span>{strat}</span>}
              </span>
            );
          })}
          {zones.map((z, i) => {
            const tag = tagPrefix(z.tag, z.label);
            const strat = z.strategy ?? (tag ? slotStrategy?.(tag) : undefined);
            return (
              <span
                className={`drawing-chip${z.color ? ' tagged' : ''}`}
                key={`${z.kind}-${z.low}-${z.high}-${i}`}
                data-drawing-kind={z.kind}
                style={z.color ? { borderColor: `${z.color}66` } : undefined}
              >
                {z.color && <i style={{ background: z.color }} />}
                {tag && <strong style={z.color ? { color: z.color } : undefined}>{tag} </strong>}
                <b>{z.kind === 'support' ? 'Support' : 'Resistance'}</b>
                <span className="mono">
                  {fmtPrice(z.low, digits)} – {fmtPrice(z.high, digits)}
                </span>
                {z.timeframe && <span>{z.timeframe}</span>}
                {strat && <span>{strat}</span>}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
