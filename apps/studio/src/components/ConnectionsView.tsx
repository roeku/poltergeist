'use client';
import { Check, FlaskConical, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ApiError, api } from '@/lib/client/api';
import type { PlatformSetup, SetupResult } from '@/lib/connections-api';
import type { DemoState } from '@/lib/demo';
import { cn } from '@/lib/utils';
import { XComingLater, YouTubeConnect } from './connections/YouTubeConnect';

const REASONS: Record<string, string> = {
  denied: 'You declined the sign-in on Google.',
  expired: 'The sign-in took longer than 5 minutes. Try again.',
  missing: 'Google did not send back what the studio needs. Try again.',
  platform: 'Google reported an error. If it said access is blocked, the app owner has to add your Google account as a test user.',
  failed: 'The sign-in could not be finished. Try again.',
};

export function DemoSwitch({ demo, onChange }: { demo: DemoState; onChange: (d: DemoState) => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const flip = async (on: boolean) => {
    setBusy(true);
    try {
      onChange(await api<DemoState>('/api/demo', { method: 'PUT', json: { on } }));
      toast.success(on ? 'Demo mode on. Nothing is posted.' : 'Demo mode off. Connected accounts can post after your approval.');
      router.refresh();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : 'Could not change demo mode.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={cn('surface flex items-start gap-4 rounded-2xl border p-5', demo.on && 'border-candle/35')} aria-label="Demo mode">
      <FlaskConical className={cn('mt-0.5 size-5 shrink-0', demo.on ? 'text-candle' : 'text-muted-foreground')} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <Label htmlFor="demo-switch" className="text-base">Demo mode</Label>
        <p className="mt-1 text-sm text-muted-foreground">
          {demo.on ? 'On: nothing is ever posted, and séances use realistic made-up numbers. No account needed.' : 'Off: a connected YouTube channel gets the Shorts you approve and publish.'}
        </p>
      </div>
      {busy ? <LoaderCircle className="mt-1 size-4 animate-spin text-muted-foreground" /> : <Switch id="demo-switch" checked={demo.on} onCheckedChange={(v) => void flip(v)} className="mt-1" />}
    </section>
  );
}

export function ConnectionsView({ initial, demo: initialDemo, result, reason }: { initial: SetupResult; demo: DemoState; result?: string; platform?: string; reason?: string }) {
  const [platforms, setPlatforms] = useState(initial.ok ? initial.platforms : []);
  const [demo, setDemo] = useState(initialDemo);
  const youtube = platforms.find((p) => p.platform === 'youtube');
  const update = (n: PlatformSetup) => setPlatforms((ps) => ps.map((p) => (p.platform === n.platform ? n : p)));
  return (
    <Page>
      <PageHeader eyebrow="Connections" title="Where the posts go">
        Sign in with Google to upload Shorts to your channel. Until then, everything is simulated and the rest of the studio works the same.
      </PageHeader>
      {result === 'connected' && <p className="flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/8 px-4 py-3 text-sm text-primary" role="status"><Check className="size-4" />YouTube is connected.</p>}
      {result === 'error' && <p className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3 text-sm text-destructive" role="alert"><TriangleAlert className="size-4 shrink-0" />{REASONS[reason ?? ''] ?? 'The sign-in failed.'}</p>}
      {!initial.ok ? (
        <p className="rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3 text-sm text-destructive" role="alert">The social server is not answering: {initial.message}</p>
      ) : (
        <div className="space-y-5">
          {youtube && <YouTubeConnect s={youtube} demo={demo.on} onChange={update} />}
          <DemoSwitch demo={demo} onChange={(d) => {
            setDemo(d);
            void api<{ platforms: PlatformSetup[] }>('/api/connections').then((r) => setPlatforms(r.platforms)).catch(() => undefined);
          }} />
          <XComingLater />
        </div>
      )}
    </Page>
  );
}
