'use client';
import { FlaskConical, LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '@/lib/client/api';
import { useRole } from '@/lib/client/role';
import type { PlatformSetup } from '@/lib/connections-api';
import type { DemoState } from '@/lib/demo';
import { cn } from '@/lib/utils';
import { ConnectCapsContext } from './caps';
import { MetaConnect } from './MetaConnect';
import { TikTokConnect } from './TikTokConnect';
import { XComingLater, YouTubeConnect } from './YouTubeConnect';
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


/** Platforms are laid out as sections: YouTube, TikTok, Instagram and Facebook, then demo mode. Only owners see the Connect, Disconnect and live-switch controls. */
export function PlatformSections({ platforms, demo, canEdit, onChange }: { platforms: PlatformSetup[]; demo: DemoState; canEdit: boolean; onChange: (n: PlatformSetup) => void }) {
  const youtube = platforms.find((p) => p.platform === 'youtube');
  const tiktok = platforms.find((p) => p.platform === 'tiktok');
  const facebook = platforms.find((p) => p.platform === 'facebook');
  const instagram = platforms.find((p) => p.platform === 'instagram');
  return (
    <ConnectCapsContext.Provider value={{ canEdit }}>
      <div className="space-y-5">
        {youtube && <YouTubeConnect s={youtube} demo={demo.on} onChange={onChange} compact />}
        {tiktok && <TikTokConnect s={tiktok} demo={demo.on} onChange={onChange} />}
        {facebook && instagram && <MetaConnect facebook={facebook} instagram={instagram} demo={demo.on} onChange={onChange} />}
        <DemoSwitch demo={demo} />
        <XComingLater />
      </div>
    </ConnectCapsContext.Provider>
  );
}
/** The connections card's body: loads the platforms from the Studio and keeps them current after each change. */
export function ConnectionsPanel() {
  const role = useRole();
  const [data, setData] = useState<{ demo: boolean; platforms: PlatformSetup[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ demo: boolean; platforms: PlatformSetup[] }>('/api/connections')
      .then((r) => {
        setData(r);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e.message : 'The social server is not answering.'));
  }, []);
  useEffect(load, [load]);
  if (error) return <p className="rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-3 text-sm text-destructive" role="alert">The social server is not answering: {error}</p>;
  if (!data) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Asking the social server…</p>;
  return (
    <PlatformSections
      platforms={data.platforms}
      demo={{ on: data.demo, source: 'env' }}
      canEdit={role === 'owner'}
      onChange={(n) => setData((d) => (d ? { ...d, platforms: d.platforms.map((p) => (p.platform === n.platform ? n : p)) } : d))}
    />
  );
}
