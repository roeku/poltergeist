import { pageViewer } from '@/lib/page-viewer';
import { DiagnosticsView } from '@/components/DiagnosticsView';

export const dynamic = 'force-dynamic';

export default async function DiagnosticsPage() {
  await pageViewer();
  return <DiagnosticsView />;
}
