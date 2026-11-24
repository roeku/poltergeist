import { requireRole, requireViewer } from '@/lib/security/http';
import { platformInput } from '@/lib/connections-api';
import { guardHostOnly } from '@/lib/security/guard';
import { callerFor } from '@/lib/hosted/mcp';

// The query holds `code` and `state`. They are passed to the social server and never logged or echoed.
function back(req: Request, result: 'connected' | 'error', platform: string, reason?: string): Response {
  const url = new URL('/connections', req.url);
  url.searchParams.set('result', result);
  url.searchParams.set('platform', platform);
  if (reason) url.searchParams.set('reason', reason);
  return new Response(null, { status: 303, headers: { location: url.toString(), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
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
  if (q.get('error')) return back(req, 'error', p.data, q.get('error') === 'access_denied' ? 'denied' : 'platform');
  const code = q.get('code');
  const state = q.get('state');
  if (!code || !state) return back(req, 'error', p.data, 'missing');
  const r = await callerFor(viewer).call('social-studio', 'auth_complete', { code, state });
  return r.ok ? back(req, 'connected', p.data) : back(req, 'error', p.data, r.error.code === 'AUTH_TIMEOUT' ? 'expired' : 'failed');
}
