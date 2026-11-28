'use client';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ApiError, api } from '@/lib/client/api';

type Kind = 'draft_waiting' | 'schedule_failed' | 'account_reconnect';
const ROWS: { kind: Kind; title: string; help: string }[] = [
  { kind: 'draft_waiting', title: 'A draft waits for my approval', help: 'Only if you can approve in that workspace. One mail per check, listing the new drafts.' },
  { kind: 'schedule_failed', title: 'A scheduled post failed', help: 'For posts you scheduled, and for every post in workspaces you own.' },
  { kind: 'account_reconnect', title: 'An account needs reconnecting', help: 'For workspaces you own, when a platform ends a connection.' },
];

export function NotificationSettings({ emailOn }: { emailOn: boolean }) {
  const [prefs, setPrefs] = useState<Record<Kind, boolean> | null>(null);
  useEffect(() => {
    api<{ prefs: Record<Kind, boolean> }>('/api/settings/notifications').then((r) => setPrefs(r.prefs)).catch(() => setPrefs(null));
  }, []);
  const set = async (kind: Kind, enabled: boolean) => {
    try {
      const r = await api<{ prefs: Record<Kind, boolean> }>('/api/settings/notifications', { method: 'PUT', json: { kind, enabled } });
      setPrefs(r.prefs);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'That did not save.');
    }
  };
  return (
    <div className="space-y-4">
      {!emailOn && <p className="text-sm text-candle">Email is not set up on this Studio (RESEND_API_KEY), so no mails go out yet. Your choices are kept.</p>}
      {ROWS.map((r) => (
        <div key={r.kind} className="flex items-start gap-3">
          <Switch id={`notify-${r.kind}`} checked={prefs?.[r.kind] ?? true} disabled={!prefs} onCheckedChange={(v) => void set(r.kind, v)} className="mt-0.5" />
          <div className="min-w-0 text-sm">
            <Label htmlFor={`notify-${r.kind}`}>{r.title}</Label>
            <p className="mt-0.5 text-xs text-muted-foreground">{r.help}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
