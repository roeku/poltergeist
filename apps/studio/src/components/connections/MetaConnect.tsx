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

/**
 * Facebook Pages and Instagram professional accounts. One Facebook Login adds every Page you pick and the Instagram
 * account linked to each, so there is one Connect button and two lists. The Meta app comes from the server host's environment.
 */
export function MetaConnect({ facebook, instagram, demo, onChange }: { facebook: PlatformSetup; instagram: PlatformSetup; demo: boolean; onChange: (s: PlatformSetup) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const { canEdit } = useConnectCaps();
  const { chatId } = useChatActions();
  const rows = [
    ...facebook.accounts.map((a) => ({ ...a, platform: 'facebook' as const })),
    ...instagram.accounts.map((a) => ({ ...a, platform: 'instagram' as const })),
  ];
  const needsReauth = rows.filter((a) => a.state === 'NEEDS_REAUTH');
  const hasApp = facebook.app.source !== 'none';
  const live = facebook.live || instagram.live;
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
      await beginConnect('facebook', chatId);
    });
  const refresh = async () => {
    const r = await api<{ platforms: PlatformSetup[] }>('/api/connections');
    for (const p of r.platforms) if (p.platform === 'facebook' || p.platform === 'instagram') onChange(p);
  };
  const disconnect = (platform: string, id: string, handle: string | null) =>
    act(`out:${id}`, async () => {
      await api(`/api/connections/${platform}?account=${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refresh();
      toast.success(`Removed ${handle ?? 'the account'} from Poltergeist. To end Meta's access too, remove the app in Facebook settings.`);
    });
  const setLive = (on: boolean) =>
    act('mode', async () => {
      for (const p of ['facebook', 'instagram']) await api(`/api/connections/${p}/mode`, { method: 'PUT', json: { simulate: !on } });
      await refresh();
      toast.success(on ? (demo ? 'Reels will post for real once demo mode is off.' : 'Approved Reels now go to the account.') : 'Reels are simulated.');
    });
  return (
    <section className="surface rounded-2xl border p-6" aria-label="Instagram and Facebook">
      <header className="flex flex-wrap items-center gap-3">
        <span className="flex size-11 items-center justify-center gap-0.5 rounded-xl bg-white/8 text-foreground ring-1 ring-white/15">
          <PlatformMark platform="instagram" className="size-4" />
          <PlatformMark platform="facebook" className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl leading-tight tracking-tight">Instagram and Facebook</h2>
          <p className="text-sm text-muted-foreground">
            {rows.length ? `${rows.length} account${rows.length === 1 ? '' : 's'} connected.` : 'Post Reels to your Facebook Pages and the Instagram accounts linked to them. One sign-in adds both.'}
          </p>
        </div>
        {live ? <Chip tone="ecto"><Radio className="size-3" />Live</Chip> : needsReauth.length ? <Chip tone="blood">Connect again</Chip> : <Chip tone="candle"><FlaskConical className="size-3" />Simulation</Chip>}
      </header>
      <div className="mt-5 space-y-4">
        {rows.length > 0 && (
          <ul className="divide-y rounded-xl border bg-background/40" aria-label="Connected Meta accounts">
            {rows.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <PlatformMark platform={a.platform} className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-medium">{a.handle ?? (a.platform === 'instagram' ? 'Instagram account' : 'Facebook Page')}</span>
                {a.state === 'NEEDS_REAUTH' ? <Chip tone="blood">Connect again</Chip> : a.live ? <Chip tone="ecto"><Radio className="size-3" />Live</Chip> : <Chip tone="candle"><FlaskConical className="size-3" />Simulation</Chip>}
                {canEdit && <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void disconnect(a.platform, a.id, a.handle)} className="gap-1.5 text-muted-foreground hover:text-destructive" aria-label={`Disconnect ${a.handle ?? 'account'}`}>
                  {busy === `out:${a.id}` ? <LoaderCircle className="animate-spin" /> : <LogOut />}Disconnect
                </Button>}
              </li>
            ))}
          </ul>
        )}
        {needsReauth.length > 0 && <p className="flex items-center gap-1.5 text-sm text-destructive"><TriangleAlert className="size-4" />Meta ended a connection. Sign in again to keep posting.</p>}
        {!canEdit ? (
          <p className="text-xs text-muted-foreground">Only workspace owners can connect accounts or change these settings.</p>
        ) : (
        <div className="flex flex-wrap items-start gap-4 rounded-xl border bg-background/40 p-4">
          {rows.length > 0 && !needsReauth.length ? (
            <>
              <Switch id="meta-live" checked={!facebook.simulate} disabled={busy !== null} onCheckedChange={(v) => void setLive(v)} className="mt-0.5" />
              <div className="min-w-0 flex-1 text-sm">
                <Label htmlFor="meta-live">Post approved Reels for real</Label>
                <p className="mt-1 text-xs text-muted-foreground">
                  {demo ? 'Demo mode is on, so posts wait until you turn it off.' : facebook.forcedSimulation ? 'POLTERGEIST_DRY_RUN=1 is set, so nothing posts.' : 'Each Reel is public. You approve every one on its draft card first.'}
                </p>
              </div>
            </>
          ) : (
            <div className="min-w-0 flex-1 text-xs text-muted-foreground">On the Meta sign-in, pick every Page you want and turn on its linked Instagram account. You need to be able to create content on the Page.</div>
          )}
          <Button size="lg" disabled={!hasApp || busy !== null} onClick={() => void connect()} className="h-11 gap-2.5 bg-white px-5 text-[#121212] hover:bg-white/90">
            {busy === 'connect' ? <LoaderCircle className="animate-spin" /> : rows.length ? <Plus /> : <PlatformMark platform="facebook" />}
            {rows.length ? 'Add Pages or accounts' : 'Connect Facebook and Instagram'}
          </Button>
        </div>
        )}
        {canEdit && !hasApp && (
          <p className="flex items-start gap-1.5 text-xs text-candle">
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            <span>No Meta app is set up on the server host yet. Set <code className="font-mono">META_APP_ID</code> and <code className="font-mono">META_APP_SECRET</code> there (see <code className="font-mono">docs/platform-setup/meta.md</code>).</span>
          </p>
        )}
      </div>
    </section>
  );
}
