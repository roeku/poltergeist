'use client';
import { Check, FlaskConical, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { api } from '@/lib/client/api';
import type { PlatformSetup, SetupResult } from '@/lib/connections-api';
import type { DemoState } from '@/lib/demo';
import { cn } from '@/lib/utils';
import { MetaConnect } from './connections/MetaConnect';
import { TikTokConnect } from './connections/TikTokConnect';
import { XComingLater, YouTubeConnect } from './connections/YouTubeConnect';
const NAME: Record<string, string> = { youtube: 'Google', tiktok: 'TikTok', x: 'X', facebook: 'Meta', instagram: 'Meta' };
const CONNECTED: Record<string, string> = { youtube: 'YouTube is connected.', tiktok: 'TikTok is connected.', facebook: 'Your Facebook Pages and Instagram accounts are connected.', instagram: 'Your Facebook Pages and Instagram accounts are connected.', x: 'X is connected.' };
function reasonText(reason: string | undefined, platform: string | undefined): string {
  const who = NAME[platform ?? ''] ?? 'The platform';
  switch (reason) {
    case 'denied':
      return `You declined the sign-in on ${who}.`;
    case 'expired':
      return 'The sign-in took longer than 5 minutes. Try again.';
    case 'missing':
      return `${who} did not send back what the studio needs. Try again.`;
    case 'platform':
      return platform === 'tiktok'
        ? 'TikTok reported an error. While the app is in the sandbox, only the test accounts added in the TikTok developer portal can connect.'
        : platform === 'facebook' || platform === 'instagram'
          ? 'Meta reported an error. While the app is in development mode, only people with a role on the app (App roles) can sign in.'
          : `${who} reported an error. If it said access is blocked, the app owner has to add your account as a test user.`;
    case 'failed':
      return 'The sign-in could not be finished. Try again.';
    default:
      return 'The sign-in failed.';
  }
}

/** Demo mode is set on the server host for everyone; this shows it. Each platform keeps its own simulation switch below. */
export function DemoSwitch({ demo }: { demo: DemoState; onChange?: (d: DemoState) => void }) {
  return (
    <section className={cn('surface flex items-start gap-4 rounded-2xl border p-5', demo.on && 'border-candle/35')} aria-label="Demo mode">
      <FlaskConical className={cn('mt-0.5 size-5 shrink-0', demo.on ? 'text-candle' : 'text-muted-foreground')} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-base font-medium">Demo mode is {demo.on ? 'on' : 'off'}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {demo.on ? 'Nothing is ever posted, and séances use realistic made-up numbers. No account needed.' : 'A connected YouTube channel gets the Shorts you approve and publish. Use the switch on a platform to keep it simulated.'}
        </p>
      </div>
    </section>
  );
}

export function ConnectionsView({ initial, demo: initialDemo, result, platform, reason }: { initial: SetupResult; demo: DemoState; result?: string; platform?: string; reason?: string }) {
  const [platforms, setPlatforms] = useState(initial.ok ? initial.platforms : []);
  const [demo, setDemo] = useState(initialDemo);
  const youtube = platforms.find((p) => p.platform === 'youtube');
  const tiktok = platforms.find((p) => p.platform === 'tiktok');
  const facebook = platforms.find((p) => p.platform === 'facebook');
  const instagram = platforms.find((p) => p.platform === 'instagram');
  const update = (n: PlatformSetup) => setPlatforms((ps) => ps.map((p) => (p.platform === n.platform ? n : p)));
  return (
    <Page>
      <PageHeader eyebrow="Connections" title="Where the posts go">
        Connect YouTube channels, TikTok accounts, Facebook Pages and Instagram accounts to post the clips you approve. Until then, everything is simulated and the rest of the studio works the same.
      </PageHeader>
      {result === 'connected' && <p className="flex items-center gap-2 rounded-xl border border-primary/40 bg-primary/8 px-4 py-3 text-sm text-primary" role="status"><Check className="size-4" />{CONNECTED[platform ?? ''] ?? 'Connected.'}</p>}
      {result === 'error' && <p className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3 text-sm text-destructive" role="alert"><TriangleAlert className="size-4 shrink-0" />{reasonText(reason, platform)}</p>}
      {!initial.ok ? (
        <p className="rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3 text-sm text-destructive" role="alert">The social server is not answering: {initial.message}</p>
      ) : (
        <div className="space-y-5">
          {youtube && <YouTubeConnect s={youtube} demo={demo.on} onChange={update} />}
          {tiktok && <TikTokConnect s={tiktok} demo={demo.on} onChange={update} />}
          {facebook && instagram && <MetaConnect facebook={facebook} instagram={instagram} demo={demo.on} onChange={update} />}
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
