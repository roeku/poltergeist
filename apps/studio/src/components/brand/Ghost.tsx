import { cn } from '@/lib/utils';

/** The studio's ghost. A sheet with a soft inner light and two hollow eyes. Decorative unless given a label. */
export function Ghost({ className, label }: { className?: string; label?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-7', className)} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <defs>
        <radialGradient id="pg-ghost-body" cx="50%" cy="35%" r="70%">
          <stop offset="0%" stopColor="oklch(0.99 0.02 160)" />
          <stop offset="65%" stopColor="oklch(0.9 0.06 160)" />
          <stop offset="100%" stopColor="oklch(0.78 0.1 158)" />
        </radialGradient>
        <filter id="pg-ghost-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.6" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path
        filter="url(#pg-ghost-glow)"
        fill="url(#pg-ghost-body)"
        d="M16 3.2c-5.9 0-10 4.3-10 10.2v13.1c0 .9 1 1.4 1.7.8l2.2-1.8 2.3 1.9c.5.4 1.2.4 1.7 0l2.1-1.8 2.1 1.8c.5.4 1.2.4 1.7 0l2.3-1.9 2.2 1.8c.7.6 1.7.1 1.7-.8V13.4c0-5.9-4.1-10.2-10-10.2Z"
      />
      <ellipse cx="12.3" cy="13.6" rx="1.7" ry="2.3" fill="oklch(0.14 0.02 295)" />
      <ellipse cx="19.7" cy="13.6" rx="1.7" ry="2.3" fill="oklch(0.14 0.02 295)" />
      <ellipse cx="16" cy="19.2" rx="1.5" ry="1.9" fill="oklch(0.14 0.02 295)" opacity="0.85" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('flex items-center gap-2.5', className)}>
      <Ghost className="animate-float motion-reduce:animate-none" />
      <span className="flex flex-col leading-none">
        <span className="font-display text-[1.45rem] tracking-tight italic">Poltergeist</span>
        <span className="mt-0.5 text-[0.6rem] font-medium tracking-[0.22em] text-muted-foreground uppercase">haunted studio</span>
      </span>
    </span>
  );
}
