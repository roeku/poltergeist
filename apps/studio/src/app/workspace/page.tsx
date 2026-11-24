import type { Metadata } from 'next';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { WorkspaceView } from '@/components/workspace/WorkspaceView';
import { pageViewer } from '@/lib/page-viewer';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Workspace' };
export default async function WorkspacePage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const viewer = await pageViewer();
  const q = await searchParams;
  return (
    <Page>
      <PageHeader eyebrow="Workspace" title={viewer.workspace.name}>
        {viewer.workspace.personal ? 'Your personal workspace.' : `You are ${viewer.workspace.role === 'editor' || viewer.workspace.role === 'owner' ? 'an' : 'a'} ${viewer.workspace.role} here.`} Channels, accounts, footage, chats and drafts belong to a workspace and are shared by its members.
      </PageHeader>
      <WorkspaceView startNew={q.new === '1'} />
    </Page>
  );
}
