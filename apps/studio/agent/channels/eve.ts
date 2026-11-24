/**
 * Who may call the agent from the browser (design 14.4). The agent process has no database access: it asks the Studio's
 * Better Auth session endpoint, forwarding the caller's cookie. In local development without sign-in, `localDev()` admits
 * the single local user. In production without sign-in nothing is admitted (eve answers 401). A signed-in user is admitted
 * only as an editor or above of the workspace the request is in, which the Studio checks on every request.
 */
import '../lib/env.ts';
import { type AuthFn, localDev } from 'eve/channels/auth';
import { eveChannel } from 'eve/channels/eve';
import { studioUrl } from '../../src/lib/server-endpoints.ts';

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function studioOrigin(): string | null {
  const raw = process.env.POLTERGEIST_PUBLIC_ORIGIN || process.env.BETTER_AUTH_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');
  return raw ? raw.replace(/\/$/, '') : null;
}

/** Chatting with the agent needs at least the editor role; viewers read chats in the Studio. */
const EDITOR_OR_ABOVE = new Set(['editor', 'publisher', 'owner']);
function workspaceCookie(cookie: string): string | undefined {
  for (const part of cookie.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === 'poltergeist_ws') return USER_ID_RE.test(v.join('=')) ? v.join('=') : undefined;
  }
  return undefined;
}
async function workspaceFor(userId: string, asked: string | undefined): Promise<{ workspaceId: string; role: string } | null> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const url = `${studioUrl()}/api/internal/membership${asked ? `?workspace=${encodeURIComponent(asked)}` : ''}`;
  const res = await fetch(url, { headers: { 'x-poltergeist-user': userId, ...(token ? { authorization: `Bearer ${token}` } : {}) }, cache: 'no-store', redirect: 'error' }).catch(() => null);
  if (!res?.ok) return null;
  const m = (await res.json().catch(() => null)) as { workspaceId?: unknown; role?: unknown } | null;
  return typeof m?.workspaceId === 'string' && USER_ID_RE.test(m.workspaceId) && typeof m.role === 'string' ? { workspaceId: m.workspaceId, role: m.role } : null;
}
const betterAuthSession: AuthFn<Request> = async (request) => {
  const origin = studioOrigin();
  const cookie = request.headers.get('cookie');
  if (!origin || !cookie || !process.env.BETTER_AUTH_SECRET) return null;
  const res = await fetch(`${origin}/api/auth/get-session`, { headers: { cookie }, redirect: 'manual', cache: 'no-store' });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { user?: { id?: string; email?: string; name?: string } } | null;
  const id = body?.user?.id;
  if (!id || !USER_ID_RE.test(id)) return null;
  // Which workspace this request acts in, checked on every request so a removed member is refused at once (Req 28.4).
  const member = await workspaceFor(id, workspaceCookie(cookie));
  if (!member || !EDITOR_OR_ABOVE.has(member.role)) return null;
  return {
    authenticator: 'better-auth',
    issuer: 'poltergeist',
    principalId: id,
    principalType: 'user',
    subject: body.user?.email ?? id,
    attributes: { email: body.user?.email ?? '', name: body.user?.name ?? '', workspaceId: member.workspaceId, role: member.role },
  };
};

export default eveChannel({
  auth: [betterAuthSession, localDev()],
  // Videos go to Vercel Blob first; messages carry the upload URL, never the bytes.
  uploadPolicy: 'disabled',
});
