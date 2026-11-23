import { pageViewer } from '@/lib/page-viewer';
import type { Metadata } from 'next';
import { ConnectionsView } from '@/components/ConnectionsView';
import { setupStatus } from '@/lib/connections-api';
import { demoState } from '@/lib/demo';
import { services } from '@/lib/services';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Connections' };

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await pageViewer();
  const q = await searchParams;
  const s = services();
  await s.ready;
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
  return <ConnectionsView initial={await setupStatus(s.router)} demo={demoState(s.settings, process.env)} result={one(q.result)} platform={one(q.platform)} reason={one(q.reason)} />;
}
