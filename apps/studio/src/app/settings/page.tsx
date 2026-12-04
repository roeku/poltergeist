import { pageViewer } from '@/lib/page-viewer';
import { Compass } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Page, PageHeader, Panel } from '@/components/page/PageHeader';
import { ModelSetup } from '@/components/setup/ModelSetup';
import { ElevenLabsSettings } from '@/components/settings/ElevenLabsSettings';
import { NotificationSettings } from '@/components/settings/NotificationSettings';
import { emailConfigured } from '@/lib/email';
import { Button } from '@/components/ui/button';
import { setupState } from '@/lib/setup-state';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const viewer = await pageViewer();
  const s = await setupState(viewer);
  const v = s.view;
  return (
    <Page>
      <PageHeader
        eyebrow="Settings"
        title="The studio’s mind"
        actions={<Button variant="outline" className="gap-1.5" render={<Link href="/welcome" />} nativeButton={false}><Compass /> Run the welcome again</Button>}
      >
        Poltergeist runs on your own AI key. Change the provider or model here at any time.
      </PageHeader>
      {v?.ready && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-primary/30 bg-primary/6 px-4 py-3 text-sm" role="status">
          <span className="size-2 rounded-full bg-primary shadow-[0_0_8px_var(--primary)]" aria-hidden="true" />
          <span>In use: <strong className="font-medium">{v.model}</strong> from {s.providers.find((p) => p.id === v.provider)?.label}</span>
          <span className="text-muted-foreground">Key {v.keyLast4 ? `ends in ${v.keyLast4} (${v.keySource === 'env' ? 'environment' : 'saved'})` : 'none'} · checked {v.verifiedAt ? new Date(v.verifiedAt).toLocaleString() : 'never'}</span>
        </p>
      )}
      <Panel title="Language model" description="Saving sends one small request that asks the model to call a tool.">
        <ModelSetup initial={v} providers={s.providers} secretKeyMissing={s.secretKeyMissing} />
      </Panel>
      <Panel title="ElevenLabs" description="For illustrated story videos. Pick each channel's voice in that channel's brand kit.">
        <ElevenLabsSettings />
      </Panel>
      <Panel title="Email" description={`Mails go to ${viewer.email}.`}>
        <NotificationSettings emailOn={emailConfigured()} />
      </Panel>
    </Page>
  );
}
