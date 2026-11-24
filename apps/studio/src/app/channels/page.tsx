import type { Metadata } from 'next';
import { ChannelsView } from '@/components/channels/ChannelsView';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { pageViewer } from '@/lib/page-viewer';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Channels' };
export default async function ChannelsPage() {
  const viewer = await pageViewer();
  return (
    <Page>
      <PageHeader eyebrow={viewer.workspace.name} title="Channels">
        Each channel is a brand or purpose with its own style, accounts and kinds of video. Séances are sorted by channel in the sidebar, and the agent follows the channel&apos;s style guide when it writes.
      </PageHeader>
      <ChannelsView />
    </Page>
  );
}
