'use client';
import { CalendarClock, LoaderCircle, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/client/api';
interface Schedule {
  id: string;
  publishAt: string;
  state: 'scheduled' | 'running' | 'published' | 'cancelled' | 'failed';
  lastError: string | null;
}
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** A local datetime-local value one hour from now, rounded to the next 5 minutes. */
function defaultTime(): string {
  const d = new Date(Date.now() + 3600_000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/**
 * Publish an approved draft later (Req 29.4). The time is the browser's local time. A draft edited after approval is
 * cancelled at its time instead of published.
 */
export function ScheduleControl({ draftId, approved, disabled, onPublished }: { draftId: string; approved: boolean; disabled: boolean; onPublished: () => void }) {
  const [s, setS] = useState<Schedule | null | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(defaultTime);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api<{ schedule: Schedule | null }>(`/api/schedules?draft=${draftId}`)
      .then((r) => {
        setS(r.schedule);
        if (r.schedule?.state === 'published') onPublished();
      })
      .catch(() => setS(null));
  }, [draftId, onPublished]);
  useEffect(load, [load]);
  if (s === undefined) return null;
  const active = s && (s.state === 'scheduled' || s.state === 'running');
  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      setOpen(false);
      load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };
  if (active) {
    return (
      <p className="flex flex-wrap items-center gap-2 rounded-xl border border-primary/30 bg-primary/6 px-3.5 py-2.5 text-sm" role="status">
        <CalendarClock className="size-4 text-primary" aria-hidden="true" />
        {s.state === 'running' ? 'Publishing now…' : `Scheduled for ${when(s.publishAt)}`}
        {s.lastError && <span className="text-xs text-muted-foreground">({s.lastError})</span>}
        {s.state === 'scheduled' && (
          <Button size="sm" variant="ghost" disabled={busy || disabled} className="ml-auto gap-1.5" onClick={() => void act(() => api(`/api/schedules/${s.id}`, { method: 'DELETE' }), 'Schedule cancelled')}>
            <X /> Cancel
          </Button>
        )}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {s && s.state !== 'published' && s.lastError && <p className="text-xs text-muted-foreground">Last schedule {s.state}: {s.lastError}</p>}
      {approved &&
        (open ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => api('/api/schedules', { method: 'POST', json: { draftId, publishAt: new Date(at).toISOString() } }), `Scheduled for ${when(new Date(at).toISOString())}`);
            }}
          >
            <div className="space-y-1">
              <Label htmlFor={`at-${draftId}`} className="text-xs">Publish at (your time)</Label>
              <Input id={`at-${draftId}`} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required className="h-9 w-56" />
            </div>
            <Button type="submit" size="sm" disabled={busy || disabled} className="gap-1.5">
              {busy ? <LoaderCircle className="animate-spin" /> : <CalendarClock />} Schedule
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
              Never mind
            </Button>
          </form>
        ) : (
          <Button size="sm" variant="outline" disabled={disabled} className="gap-1.5" onClick={() => setOpen(true)}>
            <CalendarClock /> Schedule for later
          </Button>
        ))}
    </div>
  );
}
