import type { Metadata } from 'next';
import { Page, PageHeader } from '@/components/page/PageHeader';
import { ReviewView } from '@/components/review/ReviewView';
import { pageViewer } from '@/lib/page-viewer';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Review queue' };

export default async function ReviewPage() {
  const viewer = await pageViewer();
  return (
    <Page wide>
      <PageHeader eyebrow={viewer.workspace.name} title="Review queue">
        Every draft that waits for your approval, across channels, oldest first. You approve each one on its own card: nothing is approved in bulk.
      </PageHeader>
      <ReviewView />
    </Page>
  );
}
