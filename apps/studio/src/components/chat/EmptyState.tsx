'use client';
import { Clapperboard, MoonStar, Stethoscope, Wand2 } from 'lucide-react';
import { Ghost } from '@/components/brand/Ghost';

export interface Starter {
  icon: 'clip' | 'seance' | 'check' | 'tour';
  title: string;
  text: string;
  /** Send at once instead of putting it in the composer. */
  send?: boolean;
}
const ICONS = { clip: Clapperboard, seance: MoonStar, check: Stethoscope, tour: Wand2 };

export function EmptyState({ starters, onPick }: { starters: Starter[]; onPick: (s: Starter) => void }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-10">
      <div className="relative mx-auto mb-6 grid size-20 place-items-center">
        <div className="absolute inset-0 rounded-full bg-primary/20 blur-2xl" aria-hidden="true" />
        <Ghost className="relative size-16 animate-float motion-reduce:animate-none" />
      </div>
      <h1 className="text-center font-display text-4xl leading-tight tracking-tight sm:text-5xl">
        What shall we <span className="text-ecto-gradient italic">raise</span> tonight?
      </h1>
      <p className="mx-auto mt-3 max-w-xl text-center text-balance text-muted-foreground">
        Give me a long video. I listen for the moments that grab, cut them into vertical clips with captions, and write the posts.
        Nothing is published until you approve it.
      </p>
      <ul className="mt-8 grid gap-3 sm:grid-cols-2">
        {starters.map((s) => {
          const Icon = ICONS[s.icon];
          return (
            <li key={s.title}>
              <button
                type="button"
                onClick={() => onPick(s)}
                className="surface group flex h-full w-full items-start gap-3 rounded-2xl border p-4 text-left transition hover:border-primary/40 hover:shadow-[0_0_30px_-12px_var(--primary)]"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/20" aria-hidden="true">
                  <Icon className="size-4.5" />
                </span>
                <span className="min-w-0">
                  <span className="block font-medium">{s.title}</span>
                  <span className="mt-0.5 line-clamp-2 block text-sm text-muted-foreground">{s.text}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
