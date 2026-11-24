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
const CHANNEL_ID_RE = /^ch_[0-9a-f]{20}$/;
/** The séance's channel, which the browser sends with every agent request. Only kept if it belongs to the workspace. */
const channelHeader = (request: Request): string | undefined => {
  const v = request.headers.get('x-poltergeist-channel') ?? '';
  return CHANNEL_ID_RE.test(v) ? v : undefined;
};
interface Member {
  workspaceId: string;
  role: string;
  channel: { id: string; name: string } | null;
}
async function workspaceFor(userId: string, asked: string | undefined, channel: string | undefined): Promise<Member | null> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const q = new URLSearchParams();
  if (asked) q.set('workspace', asked);
  if (channel) q.set('channel', channel);
  const url = `${studioUrl()}/api/internal/membership${q.size ? `?${q}` : ''}`;
  const res = await fetch(url, { headers: { 'x-poltergeist-user': userId, ...(token ? { authorization: `Bearer ${token}` } : {}) }, cache: 'no-store', redirect: 'error' }).catch(() => null);
  if (!res?.ok) return null;
  const m = (await res.json().catch(() => null)) as { workspaceId?: unknown; role?: unknown; channel?: { id?: unknown; name?: unknown } | null } | null;
  if (typeof m?.workspaceId !== 'string' || !USER_ID_RE.test(m.workspaceId) || typeof m.role !== 'string') return null;
  const ch = m.channel && typeof m.channel.id === 'string' && CHANNEL_ID_RE.test(m.channel.id) ? { id: m.channel.id, name: String(m.channel.name ?? '') } : null;
  return { workspaceId: m.workspaceId, role: m.role, channel: ch };
}
const channelAttributes = (m: Member): Record<string, string> => (m.channel ? { channelId: m.channel.id, channelName: m.channel.name } : {});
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
  const member = await workspaceFor(id, workspaceCookie(cookie), channelHeader(request));
  if (!member || !EDITOR_OR_ABOVE.has(member.role)) return null;
  return {
    authenticator: 'better-auth',
    issuer: 'poltergeist',
    principalId: id,
    principalType: 'user',
    subject: body.user?.email ?? id,
    attributes: { email: body.user?.email ?? '', name: body.user?.name ?? '', workspaceId: member.workspaceId, role: member.role, ...channelAttributes(member) },
  };
};

/** Local development: eve's local caller, in the local user's personal workspace, with the séance's channel. */
const local = localDev();
const localDevWithChannel: AuthFn<Request> = async (request) => {
  const p = await local(request);
  if (!p) return null;
  const channel = channelHeader(request);
  const member = channel ? await workspaceFor('local', undefined, channel) : null;
  return { ...p, attributes: { ...p.attributes, workspaceId: 'local', ...(member ? channelAttributes(member) : {}) } };
};
export default eveChannel({
  auth: [betterAuthSession, localDevWithChannel],
  // Videos go to Vercel Blob first; messages carry the upload URL, never the bytes.
  uploadPolicy: 'disabled',
});
