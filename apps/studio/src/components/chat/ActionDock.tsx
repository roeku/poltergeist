'use client';
import { ChevronRight, Hourglass } from 'lucide-react';
import { useDrafts } from '@/lib/client/drafts';
import { cardAnchor } from '../cards/frame';
import { PLATFORM_NAME, PlatformMark } from '../cards/platform';

/** Brings a card into view and lights it briefly, so the person sees where to act. */
export function revealCard(anchor: string) {
  const el = document.getElementById(anchor);
  if (!el) return;
  el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  el.classList.add('ring-2', 'ring-candle/70');
  window.setTimeout(() => el.classList.remove('ring-2', 'ring-candle/70'), 1600);
  (el.querySelector('footer button:last-of-type') as HTMLButtonElement | null)?.focus({ preventScroll: true });
}

/**
 * Pinned above the composer: everything in this séance that waits for the person. Nothing goes out without them,
 * so they must never have to scroll around to find what is waiting.
 */
export function ActionDock() {
  const { drafts } = useDrafts();
  const waiting = drafts.filter((d) => d.state !== 'PUBLISHED');
  if (waiting.length === 0) return null;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-candle/35 bg-candle/8 px-3 py-2 animate-haunt-in" role="region" aria-label="Waiting for you">
      <span className="flex items-center gap-1.5 text-xs font-medium text-candle">
        <Hourglass className="size-3.5" aria-hidden="true" />
        Waiting for you
      </span>
      {waiting.map((d) => (
        <button
          key={d.draftId}
          type="button"
          onClick={() => revealCard(cardAnchor('draft', d.draftId))}
          className="group flex items-center gap-1.5 rounded-lg border border-candle/30 bg-background/60 px-2.5 py-1 text-xs text-foreground transition hover:border-candle/70 hover:bg-candle/10"
        >
          <PlatformMark platform={d.platform} className="size-3" />
          {d.state === 'PENDING_APPROVAL' ? 'Approve' : 'Publish'} {PLATFORM_NAME[d.platform]} draft
          <ChevronRight className="size-3 text-muted-foreground transition group-hover:translate-x-0.5" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
