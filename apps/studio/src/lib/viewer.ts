/**
 * Who is making a request (Req 20.1, 20.2).
 *
 * - A Better Auth session: that user.
 * - Local development without sign-in configured: the single local user, matching the `local` user of the stdio servers.
 * - Production without sign-in configured: nobody. The Studio fails closed.
 */
import { auth, authConfigured } from './auth.ts';
import { getDb } from './db/client.ts';
import { verificationRequired } from './email.ts';

export interface Viewer {
  id: string;
  email: string;
  name: string;
  mode: 'session' | 'local';
}

export const LOCAL_VIEWER: Viewer = { id: 'local', email: 'local@poltergeist.invalid', name: 'You', mode: 'local' };

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function localModeAllowed(): boolean {
  if (process.env.POLTERGEIST_LOCAL_MODE === '0') return false;
  return !authConfigured() && process.env.NODE_ENV !== 'production' && !process.env.VERCEL;
}

export async function getViewer(headers: Headers): Promise<Viewer | null> {
  if (authConfigured()) {
    await getDb(); // PGlite migrations must be done before Better Auth reads the session
    const s = await auth.api.getSession({ headers });
    if (s?.user && verificationRequired() && !s.user.emailVerified) return null;
    if (s?.user && USER_ID_RE.test(s.user.id)) return { id: s.user.id, email: s.user.email, name: s.user.name, mode: 'session' };
    return null;
  }
  return localModeAllowed() ? LOCAL_VIEWER : null;
}
