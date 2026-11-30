'use client';
import { FlaskConical, LoaderCircle, LogOut, Plus, Radio, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Chip } from '@/components/cards/frame';
import { PlatformMark } from '@/components/cards/platform';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useChatActions } from '@/components/cards/ChatActions';
import { ApiError, api } from '@/lib/client/api';
import { beginConnect } from '@/lib/client/connect';
import { useConnectCaps } from './caps';
import type { PlatformSetup } from '@/lib/connections-api';
import { cn } from '@/lib/utils';

/** Connect TikTok accounts. The TikTok app comes from the server host's environment (sandbox keys until TikTok's audit). */
export function TikTokConnect({ s, demo, onChange }: { s: PlatformSetup; demo: boolean; onChange: (s: PlatformSetup) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const { canEdit } = useConnectCaps();
  const { chatId } = useChatActions();
  const connected = s.accounts.some((a) => a.state === 'connected');
  const needsReauth = s.accounts.filter((a) => a.state === 'NEEDS_REAUTH');
  const hasApp = s.app.source !== 'none';
  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'That did not work. Try again.');
    }
    setBusy(null);
  };
  const connect = () =>
    act('connect', async () => {
      await beginConnect('tiktok', chatId);
    });
  const disconnect = (id: string, handle: string | null) =>
    act(`out:${id}`, async () => {
      await api(`/api/connections/tiktok?account=${encodeURIComponent(id)}`, { method: 'DELETE' });
      const r = await api<{ platforms: PlatformSetup[] }>('/api/connections');
      const next = r.platforms.find((p) => p.platform === 'tiktok');
      if (next) onChange(next);
      toast.success(`Disconnected ${handle ?? 'the account'}.`);
    });
  const setLive = (live: boolean) =>
    act('mode', async () => {
      const r = await api<{ setup: PlatformSetup }>('/api/connections/tiktok/mode', { method: 'PUT', json: { simulate: !live } });
      onChange(r.setup);
      toast.success(live ? (demo ? 'TikTok will post for real once demo mode is off.' : 'Approved TikTok posts now go to the account.') : 'TikTok posts are simulated.');
    });
  return (
    <section className="surface rounded-2xl border p-6" aria-label="TikTok">
      <header className="flex flex-wrap items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl bg-white/8 text-foreground ring-1 ring-white/15"><PlatformMark platform="tiktok" className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl leading-tight tracking-tight">TikTok</h2>
          <p className="text-sm text-muted-foreground">
            {s.accounts.length ? `${s.accounts.length} account${s.accounts.length === 1 ? '' : 's'} connected.` : 'Connect an account and approved videos can post to it, or go to its TikTok inbox.'}
          </p>
        </div>
        {s.live ? <Chip tone="ecto"><Radio className="size-3" />Live</Chip> : needsReauth.length ? <Chip tone="blood">Connect again</Chip> : <Chip tone="candle"><FlaskConical className="size-3" />Simulation</Chip>}
      </header>
      <div className="mt-5 space-y-4">
        {s.sandbox && (
          <p className="flex items-start gap-1.5 rounded-lg border border-candle/30 bg-candle/8 px-3 py-2 text-xs text-candle">
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span>TikTok sandbox: only the test accounts added in the TikTok developer portal can connect, and their posts are visible only to them until TikTok reviews the app.</span>
          </p>
        )}
        {s.accounts.length > 0 && (
          <ul className="divide-y rounded-xl border bg-background/40" aria-label="Connected TikTok accounts">
            {s.accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{a.handle ?? 'TikTok account'}</span>
                {a.state === 'NEEDS_REAUTH' ? <Chip tone="blood">Connect again</Chip> : a.live ? <Chip tone="ecto"><Radio className="size-3" />Live</Chip> : <Chip tone="candle"><FlaskConical className="size-3" />Simulation</Chip>}
                {canEdit && <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void disconnect(a.id, a.handle)} className="gap-1.5 text-muted-foreground hover:text-destructive" aria-label={`Disconnect ${a.handle ?? 'account'}`}>
                  {busy === `out:${a.id}` ? <LoaderCircle className="animate-spin" /> : <LogOut />}Disconnect
                </Button>}
              </li>
            ))}
          </ul>
        )}
        {!canEdit ? (
          <p className="text-xs text-muted-foreground">Only workspace owners can connect accounts or change these settings.</p>
        ) : !connected || needsReauth.length ? (
          <>
            {needsReauth.length > 0 && <p className="flex items-center gap-1.5 text-sm text-destructive"><TriangleAlert className="size-4" />TikTok ended a connection. Connect that account again to keep posting.</p>}
            <Button size="lg" disabled={!hasApp || busy !== null} onClick={() => void connect()} className="h-11 gap-2.5 bg-white px-5 text-[#121212] hover:bg-white/90">
              {busy === 'connect' ? <LoaderCircle className="animate-spin" /> : <PlatformMark platform="tiktok" />}
              Connect TikTok
            </Button>
            {!hasApp && (
              <p className="flex items-start gap-1.5 text-xs text-candle">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <span>No TikTok app is set up on the server host yet. Set <code className="font-mono">TIKTOK_SANDBOX_CLIENT_KEY</code> and <code className="font-mono">TIKTOK_SANDBOX_CLIENT_SECRET</code> there (see <code className="font-mono">docs/platform-setup/tiktok.md</code>).</span>
              </p>
            )}
          </>
        ) : (
          <div className={cn('flex flex-wrap items-start gap-4 rounded-xl border bg-background/40 p-4')}>
            <Switch id="tt-live" checked={!s.simulate} disabled={busy !== null} onCheckedChange={(v) => void setLive(v)} className="mt-0.5" />
            <div className="min-w-0 flex-1 text-sm">
              <Label htmlFor="tt-live">Post approved videos for real</Label>
              <p className="mt-1 text-xs text-muted-foreground">
                {demo ? 'Demo mode is on, so posts wait until you turn it off.' : s.forcedSimulation ? 'POLTERGEIST_DRY_RUN=1 is set, so nothing posts.' : 'You choose who can see each video on its draft card, then approve and publish it.'}
              </p>
            </div>
            <Button size="sm" variant="outline" disabled={!hasApp || busy !== null} onClick={() => void connect()} className="gap-1.5">
              {busy === 'connect' ? <LoaderCircle className="animate-spin" /> : <Plus />}Add another account
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
