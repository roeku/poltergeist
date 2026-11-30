'use client';
import { Check, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Page, PageHeader } from '@/components/page/PageHeader';
import type { PlatformSetup, SetupResult } from '@/lib/connections-api';
import type { DemoState } from '@/lib/demo';
import { CONNECTED, reasonText } from './connections/ConnectResult';
import { PlatformSections } from './connections/ConnectionsPanel';
export function ConnectionsView({ initial, demo: initialDemo, result, platform, reason }: { initial: SetupResult; demo: DemoState; result?: string; platform?: string; reason?: string }) {
  const [platforms, setPlatforms] = useState(initial.ok ? initial.platforms : []);
  const demo = initialDemo;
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
        <PlatformSections platforms={platforms} demo={demo} canEdit onChange={update} />
      )}
    </Page>
  );
}
