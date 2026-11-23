import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getViewer, type Viewer } from './viewer.ts';

/** For server pages: the signed-in user, or a redirect to /sign-in. */
export async function pageViewer(): Promise<Viewer> {
  const viewer = await getViewer(await headers());
  if (!viewer) redirect('/sign-in');
  return viewer;
}
