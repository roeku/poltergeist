/**
 * Who is making a request (Req 20.1, 20.2), and in which workspace (Req 28.1, 28.2).
 *
 * - A Better Auth session: that user.
 * - Local development without sign-in configured: the single local user, matching the `local` user of the stdio servers.
 * - Production without sign-in configured: nobody. The Studio fails closed.
 *
 * The workspace is the one the workspace cookie names if the user is a member there, otherwise their personal workspace.
 */
import { auth, authConfigured } from './auth.ts';
import { getDb } from './db/client.ts';
import { verificationRequired } from './email.ts';
import { currentWorkspace, ensureLocalUser, LOCAL_USER_ID, WORKSPACE_COOKIE, type WorkspaceRef } from './workspaces.ts';

export interface Viewer {
  id: string;
  email: string;
  name: string;
  mode: 'session' | 'local';
  /** The workspace this request acts in, and the user's role there. */
  workspace: WorkspaceRef;
}

const LOCAL_WORKSPACE: WorkspaceRef = { id: LOCAL_USER_ID, name: 'Personal', personal: true, role: 'owner' };
export const LOCAL_VIEWER: Viewer = { id: LOCAL_USER_ID, email: 'local@poltergeist.invalid', name: 'You', mode: 'local', workspace: LOCAL_WORKSPACE };

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function localModeAllowed(): boolean {
  if (process.env.POLTERGEIST_LOCAL_MODE === '0') return false;
  return !authConfigured() && process.env.NODE_ENV !== 'production' && !process.env.VERCEL;
}

/** The workspace cookie's value, if the request has one. */
export function workspaceCookie(headers: Headers): string | undefined {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === WORKSPACE_COOKIE) {
      try {
        return decodeURIComponent(v.join('='));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export async function getViewer(headers: Headers): Promise<Viewer | null> {
  if (authConfigured()) {
    await getDb(); // PGlite migrations must be done before Better Auth reads the session
    const s = await auth.api.getSession({ headers });
    if (s?.user && verificationRequired() && !s.user.emailVerified) return null;
    if (s?.user && USER_ID_RE.test(s.user.id)) {
      const workspace = await currentWorkspace(s.user.id, workspaceCookie(headers));
      return { id: s.user.id, email: s.user.email, name: s.user.name, mode: 'session', workspace };
    }
    return null;
  }
  if (!localModeAllowed()) return null;
  await ensureLocalUser(LOCAL_USER_ID);
  return { ...LOCAL_VIEWER, workspace: await currentWorkspace(LOCAL_USER_ID, workspaceCookie(headers)) };
}
