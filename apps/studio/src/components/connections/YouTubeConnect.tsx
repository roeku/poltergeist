'use client';
import { Check, ChevronDown, ExternalLink, FlaskConical, KeyRound, LoaderCircle, LogOut, Plus, Radio, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Chip } from '@/components/cards/frame';
import { PlatformMark } from '@/components/cards/platform';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useChatActions } from '@/components/cards/ChatActions';
import { ApiError, api } from '@/lib/client/api';
import { beginConnect } from '@/lib/client/connect';
import { useConnectCaps } from './caps';
import type { PlatformSetup } from '@/lib/connections-api';
import { cn } from '@/lib/utils';

function GoogleG({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn('size-4', className)} aria-hidden="true">
      <path fill="#4285F4" d="M22.6 12.3c0-.8-.1-1.5-.2-2.3H12v4.3h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2.1-1.9 3.3-4.8 3.3-8Z" />
      <path fill="#34A853" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.7c-1 .7-2.2 1-3.7 1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23Z" />
      <path fill="#FBBC05" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.7-2.8Z" />
      <path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.6l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4Z" />
    </svg>
  );
}

/** The person's own Google app, for anyone who would rather not use the one that ships with Poltergeist. */
function OwnApp({ s, onChange }: { s: PlatformSetup; onChange: (s: PlatformSetup) => void }) {
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const r = await api<{ setup: PlatformSetup }>('/api/connections/youtube/app', { method: 'PUT', json: { clientId, ...(clientSecret ? { clientSecret } : {}) } });
      onChange(r.setup);
      setClientId('');
      setClientSecret('');
      toast.success('Your Google app is saved. Sign in to use it.');
    });
  const forget = () =>
    run(async () => {
      const r = await api<{ setup: PlatformSetup }>('/api/connections/youtube/app', { method: 'DELETE' });
      onChange(r.setup);
      toast.success(r.setup.app.source === 'bundled' ? 'Back to the Poltergeist Google app.' : 'Your Google app is forgotten.');
    });
  if (s.app.source === 'env') {
    return <p className="text-sm text-muted-foreground">Set by <code className="font-mono text-xs">GOOGLE_CLIENT_ID</code> in the environment (client ID {s.app.clientIdHint}). It wins over anything saved here.</p>;
  }
  return (
    <div className="space-y-4 text-sm">
      {s.app.source === 'saved' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-background/40 px-3 py-2">
          <KeyRound className="size-4 text-primary" aria-hidden="true" />
          <span>Using your app, client ID {s.app.clientIdHint}</span>
          <span className="flex-1" />
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void forget()} className="text-muted-foreground hover:text-destructive">Forget it</Button>
        </div>
      )}
      <ol className="list-decimal space-y-1.5 pl-5 text-muted-foreground marker:text-muted-foreground">
        <li>In <a className="text-primary underline-offset-4 hover:underline" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer noopener">Google Cloud</a>, create a project and turn on the YouTube Data API v3 and YouTube Analytics API.</li>
        <li>Under <strong className="font-medium text-foreground">Google Auth platform → Clients</strong>, create a client of type <strong className="font-medium text-foreground">Desktop app</strong>. No redirect address is needed.</li>
        <li>Paste its client ID and secret here.</li>
      </ol>
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="space-y-1.5">
          <Label htmlFor="own-cid">Client ID</Label>
          <Input id="own-cid" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="1234-abc.apps.googleusercontent.com" autoComplete="off" spellCheck={false} required />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="own-cs">Client secret</Label>
          <Input id="own-cs" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} autoComplete="off" spellCheck={false} required={!(s.app.source === 'saved' && s.app.hasSecret)} />
        </div>
        <div className="sm:col-span-2">
          <Button type="submit" variant="secondary" disabled={busy || !clientId.trim()}>{busy && <LoaderCircle className="animate-spin" />}Use my app</Button>
        </div>
      </form>
    </div>
  );
}

/** One button to connect YouTube. Everything about apps and keys is under Advanced. */
export function YouTubeConnect({ s, demo, onChange, compact }: { s: PlatformSetup; demo: boolean; onChange: (s: PlatformSetup) => void; compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const { canEdit } = useConnectCaps();
  const { chatId } = useChatActions();
  const signedIn = s.accounts.some((a) => a.state === 'connected');
  const needsReauth = s.accounts.filter((a) => a.state === 'NEEDS_REAUTH');
  const hasApp = s.app.source !== 'none';
  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    try {
      await fn();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'That did not work. Try again.');
      setBusy(null);
      return;
    }
    setBusy(null);
  };
  const signIn = () =>
    act('signin', async () => {
      await beginConnect('youtube', chatId);
    });
  const signOut = (id: string, handle: string | null) =>
    act(`signout:${id}`, async () => {
      await api(`/api/connections/youtube?account=${encodeURIComponent(id)}`, { method: 'DELETE' });
      const r = await api<{ platforms: PlatformSetup[] }>('/api/connections');
      const next = r.platforms.find((p) => p.platform === 'youtube');
      if (next) onChange(next);
      toast.success(`Disconnected ${handle ?? 'the channel'}.`);
    });
  const setLive = (live: boolean) =>
    act('mode', async () => {
      const r = await api<{ setup: PlatformSetup }>('/api/connections/youtube/mode', { method: 'PUT', json: { simulate: !live } });
      onChange(r.setup);
      toast.success(live ? (demo ? 'YouTube will post for real once demo mode is off.' : 'Approved Shorts now upload to your channel.') : 'YouTube posts are simulated.');
    });

  return (
    <section className={cn('surface rounded-2xl border', compact ? 'p-5' : 'p-6')} aria-label="YouTube">
      <header className="flex flex-wrap items-center gap-3">
        <span className="grid size-11 place-items-center rounded-xl bg-[#ff0033]/12 text-[#ff4d6d] ring-1 ring-[#ff0033]/25"><PlatformMark platform="youtube" className="size-5" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-2xl leading-tight tracking-tight">YouTube Shorts</h2>
          <p className="text-sm text-muted-foreground">
            {s.accounts.length ? `${s.accounts.length} channel${s.accounts.length === 1 ? '' : 's'} connected.` : 'Sign in once per channel and approved Shorts can upload to it.'}
          </p>
        </div>
        {s.live ? (
          <Chip tone="ecto"><Radio className="size-3" />Live</Chip>
        ) : needsReauth.length ? (
          <Chip tone="blood">Sign in again</Chip>
        ) : (
          <Chip tone="candle"><FlaskConical className="size-3" />Simulation</Chip>
        )}
      </header>

      <div className="mt-5 space-y-4">
        {s.accounts.length > 0 && (
          <ul className="divide-y rounded-xl border bg-background/40" aria-label="Connected channels">
            {s.accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{a.handle ?? 'YouTube channel'}</span>
                {a.state === 'NEEDS_REAUTH' ? <Chip tone="blood">Sign in again</Chip> : a.live ? <Chip tone="ecto"><Radio className="size-3" />Live</Chip> : <Chip tone="candle"><FlaskConical className="size-3" />Simulation</Chip>}
                {canEdit && <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void signOut(a.id, a.handle)} className="gap-1.5 text-muted-foreground hover:text-destructive" aria-label={`Disconnect ${a.handle ?? 'channel'}`}>
                  {busy === `signout:${a.id}` ? <LoaderCircle className="animate-spin" /> : <LogOut />}Disconnect
                </Button>}
              </li>
            ))}
          </ul>
        )}
        {!canEdit ? (
          <p className="text-xs text-muted-foreground">Only workspace owners can connect accounts or change these settings.</p>
        ) : !signedIn || needsReauth.length ? (
          <>
            {needsReauth.length > 0 && <p className="flex items-center gap-1.5 text-sm text-destructive"><TriangleAlert className="size-4" />Google ended a sign-in. Sign in with that channel again to keep posting.</p>}
            <Button size="lg" disabled={!hasApp || busy !== null} onClick={() => void signIn()} className="h-11 gap-2.5 bg-white px-5 text-[#1f1f1f] hover:bg-white/90">
              {busy === 'signin' ? <LoaderCircle className="animate-spin" /> : <GoogleG />}
              Sign in with Google
            </Button>
            {hasApp ? (
              <p className="text-xs text-muted-foreground">
                Google asks which channel Poltergeist may upload to. If Google says the app is unverified, choose <em>Advanced</em>, then <em>Go to Poltergeist</em>. The sign-in stays on this computer.
              </p>
            ) : (
              <p className="flex items-start gap-1.5 text-xs text-candle">
                <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                <span>This copy of Poltergeist has no Google app built in yet. The person who set it up adds one in <code className="font-mono">config/oauth-apps.json</code> (see <code className="font-mono">docs/google-app-setup.md</code>), or you can use your own under Advanced.</span>
              </p>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-start gap-4 rounded-xl border bg-background/40 p-4">
            <Switch id="yt-live" checked={!s.simulate} disabled={busy !== null} onCheckedChange={(v) => void setLive(v)} className="mt-0.5" />
            <div className="min-w-0 flex-1 text-sm">
              <Label htmlFor="yt-live">Upload approved Shorts for real</Label>
              <p className="mt-1 text-xs text-muted-foreground">
                {demo ? 'Demo mode is on, so uploads wait until you turn it off.' : s.forcedSimulation ? 'POLTERGEIST_DRY_RUN=1 is set, so nothing uploads.' : 'Shorts upload as private unless the draft says otherwise. You still approve and publish each one.'}
              </p>
            </div>
            <Button size="sm" variant="outline" disabled={!hasApp || busy !== null} onClick={() => void signIn()} className="gap-1.5">
              {busy === 'signin' ? <LoaderCircle className="animate-spin" /> : <Plus />}Add another channel
            </Button>
          </div>
        )}

        {canEdit && <div className="border-t pt-3">
          <button type="button" onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ChevronDown className={cn('size-3.5 transition-transform', advanced && 'rotate-180')} aria-hidden="true" />
            Advanced: use your own Google app
            {s.app.source === 'saved' && <Check className="size-3.5 text-primary" aria-label="in use" />}
          </button>
          {advanced && <div className="mt-3"><OwnApp s={s} onChange={onChange} /></div>}
        </div>}
      </div>
    </section>
  );
}

export function XComingLater() {
  return (
    <section className="flex items-start gap-3 rounded-2xl border border-dashed p-5 text-sm" aria-label="X">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"><PlatformMark platform="x" /></span>
      <div>
        <p className="font-medium">X <span className="ml-1 text-xs font-normal text-muted-foreground">not available yet</span></p>
        <p className="mt-0.5 text-muted-foreground">X charges for every post made through its API, so Poltergeist does not post there yet. You can still download any clip and its captions from its card and post it yourself.</p>
        <a className="mt-1 inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline" href="https://docs.x.com/x-api/getting-started/pricing" target="_blank" rel="noreferrer noopener">X API pricing <ExternalLink className="size-3" aria-hidden="true" /></a>
      </div>
    </section>
  );
}
