import type { Metadata } from 'next';
import { FormatsView } from '@/components/formats/FormatsView';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { pageViewer } from '@/lib/page-viewer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Formats' };

export default async function FormatsPage() {
  const viewer = await pageViewer();
  return (
    <Page wide>
      <PageHeader eyebrow={viewer.workspace.name} title="Formats">
        A format is a kind of video you make again and again, with instructions for the agent: shape, length, captions and how to choose the moment. Switch formats on for the channels that use them.
      </PageHeader>
      <FormatsView />
    </Page>
  );
}
