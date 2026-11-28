import type { Metadata } from 'next';
import { LibraryView } from '@/components/library/LibraryView';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { pageViewer } from '@/lib/page-viewer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Library' };

export default async function LibraryPage() {
  const viewer = await pageViewer();
  return (
    <Page wide>
      <PageHeader eyebrow={viewer.workspace.name} title="Library">
        Everything uploaded, imported or rendered in this workspace, for every channel to reuse. Ask the agent for something from here by name, or add tags to find it later.
      </PageHeader>
      <LibraryView />
    </Page>
  );
}
