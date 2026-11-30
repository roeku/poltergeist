'use client';
import { CalendarClock, Check, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Chip } from '@/components/cards/frame';
import { PLATFORM_NAME, PlatformMark, type PlatformId } from '@/components/cards/platform';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiError, api } from '@/lib/client/api';
import type { PlannedPost } from '@/lib/schedules';
import { cn } from '@/lib/utils';

const STATE = {
  scheduled: { label: 'Scheduled', tone: 'spectre' },
  running: { label: 'Posting now', tone: 'ecto' },
  published: { label: 'Posted', tone: 'ecto' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  failed: { label: 'Failed', tone: 'blood' },
} as const;

const localInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const isPlatform = (p: string): p is PlatformId => p in PLATFORM_NAME;

export function Row({ p, canEdit, onChange }: { p: PlannedPost; canEdit: boolean; onChange: (p: PlannedPost) => void }) {
  const [moving, setMoving] = useState(false);
  const [when, setWhen] = useState(localInput(p.publishAt));
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'That did not work. Try again.');
    }
    setBusy(false);
  };
  const s = STATE[p.state];
  const text = p.title ?? p.caption;
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <time dateTime={p.publishAt} className="w-44 shrink-0 font-mono text-xs tabular-nums">{new Date(p.publishAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</time>
        <p className="min-w-0 flex-1 truncate">{text || <span className="text-muted-foreground">Draft {p.draftId}</span>}</p>
        <Chip tone={s.tone}>{s.label}</Chip>
        {canEdit && p.state === 'scheduled' && (
          <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMoving((m) => !m)} className="gap-1.5"><CalendarClock />Change time</Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              className="gap-1.5 text-muted-foreground hover:text-destructive"
              onClick={() => void run(async () => {
                await api(`/api/schedules/${p.id}`, { method: 'DELETE' });
                onChange({ ...p, state: 'cancelled', lastError: 'Cancelled.' });
                toast.success('Cancelled. The draft stays approved; nothing was posted.');
              })}
            >
              <X />Cancel
            </Button>
          </>
        )}
      </div>
      {moving && (
        <form
          className="flex flex-wrap items-center gap-2 pl-0 sm:pl-47"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              const r = await api<{ schedule: PlannedPost }>(`/api/schedules/${p.id}`, { method: 'PATCH', json: { publishAt: new Date(when).toISOString() } });
              onChange({ ...p, ...r.schedule });
              setMoving(false);
              toast.success('Moved.');
            });
          }}
        >
          <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="New time" className="w-56" required />
          <Button type="submit" size="sm" disabled={busy} className="gap-1.5">{busy ? <LoaderCircle className="animate-spin" /> : <Check />}Save</Button>
        </form>
      )}
      {p.lastError && p.state !== 'cancelled' && <p className="flex items-center gap-1.5 text-xs text-candle sm:pl-47"><TriangleAlert className="size-3.5" />{p.lastError}</p>}
      {p.state === 'cancelled' && p.lastError && p.lastError !== 'Cancelled.' && <p className="text-xs text-muted-foreground sm:pl-47">{p.lastError}</p>}
      {p.postUrl && /^https:\/\//.test(p.postUrl) && <a href={p.postUrl} target="_blank" rel="noreferrer noopener" className="text-xs text-primary underline underline-offset-4 sm:pl-47">Open the post</a>}
    </li>
  );
}

/** A list per account of what goes out when, with cancel and change time. Not a dashboard: no charts, no totals. */
export function ScheduleView() {
  const [posts, setPosts] = useState<PlannedPost[] | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState('');
  const load = useCallback(() => {
    api<{ posts: PlannedPost[]; canEdit: boolean }>('/api/schedules')
      .then((r) => {
        setPosts(r.posts);
        setCanEdit(r.canEdit);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'The schedule did not load.'));
  }, []);
  useEffect(load, [load]);
  const channels = useMemo(() => [...new Map((posts ?? []).flatMap((p) => p.channels).map((c) => [c.id, c.name])).entries()], [posts]);
  const groups = useMemo(() => {
    const shown = (posts ?? []).filter((p) => !channel || p.channels.some((c) => c.id === channel));
    const m = new Map<string, { label: string; platform: string; posts: PlannedPost[] }>();
    for (const p of shown) {
      const key = `${p.platform}:${p.account?.id ?? 'none'}`;
      const label = p.account?.handle ?? (p.account ? p.account.id : 'Simulated account');
      m.set(key, { label, platform: p.platform, posts: [...(m.get(key)?.posts ?? []), p] });
    }
    return [...m.values()];
  }, [posts, channel]);
  if (error) return <p className="text-sm text-destructive" role="alert">{error}</p>;
  if (!posts) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Loading the schedule…</p>;
  if (!posts.length) return <p className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">Nothing is scheduled. Approve a draft, then pick a time on its card.</p>;
  return (
    <div className="space-y-5">
      {channels.length > 0 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by channel">
          <Button size="sm" variant={channel === '' ? 'secondary' : 'ghost'} aria-pressed={channel === ''} onClick={() => setChannel('')}>All channels</Button>
          {channels.map(([id, name]) => <Button key={id} size="sm" variant={channel === id ? 'secondary' : 'ghost'} aria-pressed={channel === id} onClick={() => setChannel(id)}>{name}</Button>)}
        </div>
      )}
      {groups.map((g) => (
        <section key={`${g.platform}:${g.label}`} className="surface rounded-2xl border" aria-label={`${g.label} on ${isPlatform(g.platform) ? PLATFORM_NAME[g.platform] : g.platform}`}>
          <header className="flex items-center gap-2.5 border-b px-4 py-3">
            {isPlatform(g.platform) && <PlatformMark platform={g.platform} className="size-4" />}
            <h2 className="font-medium">{g.label}</h2>
            <span className="text-xs text-muted-foreground">{isPlatform(g.platform) ? PLATFORM_NAME[g.platform] : g.platform}</span>
          </header>
          <ul className={cn('divide-y')}>
            {g.posts.map((p) => <Row key={p.id} p={p} canEdit={canEdit} onChange={(n) => setPosts((xs) => xs?.map((x) => (x.id === n.id ? n : x)) ?? xs)} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
