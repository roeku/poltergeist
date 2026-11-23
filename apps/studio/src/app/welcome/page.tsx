import { pageViewer } from '@/lib/page-viewer';
import type { Metadata } from 'next';
import { Welcome } from '@/components/setup/Welcome';
import { setupState } from '@/lib/setup-state';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Welcome' };

export default async function WelcomePage() {
  const viewer = await pageViewer();
  const s = await setupState(viewer);
  return <Welcome initial={s.view} providers={s.providers} secretKeyMissing={s.secretKeyMissing} hasSample={s.samplePath !== null} />;
}
