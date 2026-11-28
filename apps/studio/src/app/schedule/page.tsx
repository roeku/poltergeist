import type { Metadata } from 'next';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { ScheduleView } from '@/components/schedule/ScheduleView';
import { pageViewer } from '@/lib/page-viewer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Schedule' };

export default async function SchedulePage() {
  const viewer = await pageViewer();
  return (
    <Page wide>
      <PageHeader eyebrow={viewer.workspace.name} title="Schedule">
        What goes out when, per account, and what went out in the last 7 days. Change a time or cancel a post that has not started. A draft edited after it was scheduled is never posted.
      </PageHeader>
      <ScheduleView />
    </Page>
  );
}
