// Small shared UI building blocks used across every page.

import type { ReactNode } from 'react';
import type { Action } from '../engine/types';

export function ActionBadge({ action, size = 'md' }: { action: Action | string; size?: 'sm' | 'md' | 'lg' }) {
  const cls = action === 'BUY' ? 'buy' : action === 'SELL' ? 'sell' : action === 'WAIT' ? 'wait' : action === 'CONSOLIDATION' ? 'consol' : 'none';
  return <span className={`action-badge action-${cls} size-${size}`}>{action}</span>;
}

export function Card({ title, subtitle, right, children, className = '', pad = true }: {
  title?: ReactNode;
  subtitle?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
  className?: string;
  pad?: boolean;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || right) && (
        <header className="card-head">
          <div className="card-head-text">
            {title && <h3 className="card-title">{title}</h3>}
            {subtitle && <p className="card-sub">{subtitle}</p>}
          </div>
          {right && <div className="card-head-right">{right}</div>}
        </header>
      )}
      <div className={pad ? 'card-body' : 'card-body no-pad'}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, tone = 'neutral', sub }: { label: string; value: ReactNode; tone?: 'good' | 'bad' | 'neutral' | 'gold' | 'blue'; sub?: ReactNode }) {
  return (
    <div className={`stat tone-${tone}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {sub && <span className="stat-sub">{sub}</span>}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function DemoFlag({ isLive, source }: { isLive?: boolean; source?: string }) {
  const live = Boolean(isLive) && String(source || '').toLowerCase() === 'live';
  return <span className={`data-flag ${live ? 'live' : 'demo'}`}>{live ? 'LIVE DATA' : 'DEMO DATA'}</span>;
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="spinner-wrap">
      <span className="spinner" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-box" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export function fmt(n: number | null | undefined, digits = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
