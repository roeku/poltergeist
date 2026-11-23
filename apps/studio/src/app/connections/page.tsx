import { pageViewer } from '@/lib/page-viewer';
import type { Metadata } from 'next';
import { ConnectionsView } from '@/components/ConnectionsView';
import { setupStatus } from '@/lib/connections-api';
import { demoState } from '@/lib/demo';
import { callerFor } from '@/lib/hosted/mcp';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Connections' };

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await pageViewer();
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (typeof v === 'string' ? v : undefined);
  return <ConnectionsView initial={await setupStatus(callerFor(viewer))} demo={demoState(process.env)} result={one(q.result)} platform={one(q.platform)} reason={one(q.reason)} />;
}
