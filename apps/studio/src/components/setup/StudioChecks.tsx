'use client';
import { Check, CircleDashed, Copy, LoaderCircle, X } from 'lucide-react';
import { toast } from 'sonner';
import type { StudioCheck } from './checks';
import { cn } from '@/lib/utils';

function FixCommand({ cmd }: { cmd: string }) {
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(cmd).then(() => toast.success('Copied. Run it in the project folder.'))}
      className="group mt-1.5 inline-flex items-center gap-2 rounded-lg border bg-background/70 px-2.5 py-1 font-mono text-xs text-primary hover:border-primary/40"
      aria-label={`Copy command: ${cmd}`}
    >
      {cmd}
      <Copy className="size-3 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
    </button>
  );
}

export function StudioChecks({ checks }: { checks: StudioCheck[] }) {
  return (
    <ul className="divide-y rounded-2xl border bg-background/30">
      {checks.map((c) => (
        <li key={c.id} className="flex gap-3 px-4 py-3">
          <span
            className={cn(
              'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full',
              c.ok === true ? 'bg-primary/15 text-primary' : c.ok === false ? 'bg-destructive/15 text-destructive' : 'bg-muted text-muted-foreground',
            )}
            aria-hidden="true"
          >
            {c.ok === true ? <Check className="size-3" /> : c.ok === false ? <X className="size-3" /> : c.optional ? <CircleDashed className="size-3" /> : <LoaderCircle className="size-3 animate-spin" />}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium">
              <span className="sr-only">{c.ok === true ? 'Ready: ' : c.ok === false ? 'Problem: ' : c.optional ? 'Optional: ' : 'Checking: '}</span>
              {c.title}
            </p>
            {c.detail && <p className="text-xs break-words text-muted-foreground">{c.detail}</p>}
            {c.fix && <FixCommand cmd={c.fix} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
