import { requireRole, requireViewer } from '@/lib/security/http';
import { platformInput } from '@/lib/connections-api';
import { guardHostOnly } from '@/lib/security/guard';
import { callerFor } from '@/lib/hosted/mcp';
import { clearConnectChatCookie, readConnectChat } from '@/lib/connect-cookie';
import { chatInWorkspace, isChatId } from '@/lib/store/pg-chats';
import type { Viewer } from '@/lib/viewer';

// The query holds `code` and `state`. They are passed to the social server and never logged or echoed.
const HEADERS = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
/**
 * Back to the séance the sign-in started from (the connect route's cookie), if that séance is in the signed-in workspace;
 * otherwise to /connections, which opens the connections card. The cookie is cleared either way.
 */
async function back(req: Request, viewer: Viewer, result: 'connected' | 'error', platform: string, reason?: string): Promise<Response> {
  const chatId = readConnectChat(req.headers);
  const headers = new Headers(HEADERS);
  if (chatId !== null) headers.append('set-cookie', clearConnectChatCookie());
  let url: URL;
  if (isChatId(chatId) && (await chatInWorkspace(viewer.workspace.id, chatId))) {
    url = new URL('/', req.url);
    url.searchParams.set('c', chatId);
    if (result === 'connected') url.searchParams.set('connected', platform);
    else {
      url.searchParams.set('connect_error', reason ?? 'failed');
      url.searchParams.set('platform', platform);
    }
  } else {
    url = new URL('/connections', req.url);
    url.searchParams.set('result', result);
    url.searchParams.set('platform', platform);
    if (reason) url.searchParams.set('reason', reason);
  }
  headers.set('location', url.toString());
  return new Response(null, { status: 303, headers });
}
export async function GET(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  const blocked = guardHostOnly(req);
  if (blocked) return blocked;
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  const forbidden = requireRole(viewer, 'owner');
  if (forbidden) return forbidden;
  const p = platformInput.safeParse((await ctx.params).platform);
  if (!p.success) return new Response('Unknown platform', { status: 404 });
  const q = new URL(req.url).searchParams;
  if (q.get('error')) return back(req, viewer, 'error', p.data, q.get('error') === 'access_denied' ? 'denied' : 'platform');
  const code = q.get('code');
  const state = q.get('state');
  if (!code || !state) return back(req, viewer, 'error', p.data, 'missing');
  const r = await callerFor(viewer).call('social-studio', 'auth_complete', { code, state });
  return r.ok ? back(req, viewer, 'connected', p.data) : back(req, viewer, 'error', p.data, r.error.code === 'AUTH_TIMEOUT' ? 'expired' : 'failed');
}
