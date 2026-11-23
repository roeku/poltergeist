import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const fmtTime = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const clipUrl = (rel: string): string => `/api/clips/${rel.split('/').map(encodeURIComponent).join('/')}`;
export const cardAnchor = (kind: string, id: string) => `card-${kind}-${id.replace(/[^\w-]/g, '')}`;

/**
 * Every card in the chat. `attention` lights it with the candle edge: the person has to do something here.
 * The label names the region for screen readers (and tests).
 */
export function CardFrame({
  label,
  title,
  subtitle,
  icon,
  badges,
  attention,
  anchor,
  footer,
  children,
  className,
}: {
  label: string;
  title: ReactNode;
  subtitle?: ReactNode;
  icon: ReactNode;
  badges?: ReactNode;
  attention?: boolean;
  anchor?: string;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section
      id={anchor}
      aria-label={label}
      data-attention={attention || undefined}
      className={cn('surface relative w-full scroll-mt-6 overflow-hidden rounded-2xl border animate-haunt-in motion-reduce:animate-none', attention && 'candle-lit', className)}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent" aria-hidden="true" />
      <header className="flex items-start gap-3 px-5 pt-4 pb-3">
        <div className={cn('grid size-9 shrink-0 place-items-center rounded-xl ring-1', attention ? 'bg-candle/12 text-candle ring-candle/25' : 'bg-primary/10 text-primary ring-primary/20')} aria-hidden="true">
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[1.35rem] leading-tight tracking-tight">{title}</h3>
          {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {badges && <div className="flex shrink-0 flex-wrap justify-end gap-1.5">{badges}</div>}
      </header>
      {children && <div className="px-5 pb-5">{children}</div>}
      {footer && <footer className="flex flex-wrap items-center gap-2 border-t bg-background/30 px-5 py-3">{footer}</footer>}
    </section>
  );
}

/** Small status chips. Tones follow the theme: ecto for good or live, candle for waiting or simulated, blood for problems. */
export function Chip({ children, tone = 'muted', className }: { children: ReactNode; tone?: 'muted' | 'ecto' | 'candle' | 'blood' | 'spectre'; className?: string }) {
  const c = {
    muted: 'border-border bg-muted/50 text-muted-foreground',
    ecto: 'border-primary/30 bg-primary/10 text-primary',
    candle: 'border-candle/35 bg-candle/10 text-candle',
    blood: 'border-destructive/35 bg-destructive/10 text-destructive',
    spectre: 'border-spectre/35 bg-spectre/10 text-spectre',
  }[tone];
  return <span className={cn('inline-flex h-6 items-center gap-1 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap', c, className)}>{children}</span>;
}

/** A score from 0 to 100 as a ring. */
export function ScoreRing({ score, size = 52, label }: { score: number; size?: number; label?: string }) {
  const r = (size - 6) / 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, score));
  const tone = v >= 75 ? 'var(--primary)' : v >= 50 ? 'var(--candle)' : 'var(--muted-foreground)';
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }} role="img" aria-label={label ?? `Score ${Math.round(v)} out of 100`}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth="4" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone} strokeWidth="4" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - v / 100)} style={{ filter: `drop-shadow(0 0 4px ${tone})` }} />
      </svg>
      <span className="absolute font-mono text-sm font-semibold tabular-nums">{Math.round(v)}</span>
    </div>
  );
}

/** Where a range sits in the whole video. */
export function RangeBar({ startS, endS, totalS }: { startS: number; endS: number; totalS: number }) {
  if (!(totalS > 0)) return null;
  const left = (startS / totalS) * 100;
  const width = Math.max(1.5, ((endS - startS) / totalS) * 100);
  return (
    <div className="flex items-center gap-2 font-mono text-[0.7rem] text-muted-foreground tabular-nums" aria-label={`From ${fmtTime(startS)} to ${fmtTime(endS)} of ${fmtTime(totalS)}`}>
      <span>{fmtTime(startS)}</span>
      <div className="relative h-1.5 flex-1 rounded-full bg-muted" aria-hidden="true">
        <div className="absolute inset-y-0 rounded-full bg-primary/80 shadow-[0_0_8px_var(--primary)]" style={{ left: `${left}%`, width: `${width}%` }} />
      </div>
      <span>{fmtTime(totalS)}</span>
    </div>
  );
}
