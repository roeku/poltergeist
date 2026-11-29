import { isTrustedAuthorizeUrl, platformInput } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { callerFor } from '@/lib/hosted/mcp';

/** Starts the sign-in. The social server keeps the PKCE verifier and the state. This route only hands the browser the platform's URL. */
export function POST(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return route(req, async ({ viewer }) => {
    const p = platformInput.safeParse((await ctx.params).platform);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Unknown platform.');
    const c = callerFor(viewer);
    // Exact: the URL's `state` must reach the platform unchanged (redaction would replace it).
    const r = await c.call('social-studio', 'auth_begin', { platform: p.data }, { exact: true });
    if (!r.ok) return jsonError(r.error.code === 'AUTH_REQUIRED' ? 409 : 502, r.error.code, r.error.message);
    const url = String(r.data.authorize_url ?? '');
    if (!isTrustedAuthorizeUrl(url)) return jsonError(502, 'BAD_RESPONSE', 'The sign-in address was not one we trust.');
    return jsonOk({ authorizeUrl: url, expiresAt: r.data.expires_at });
  }, { role: 'owner' });
}
