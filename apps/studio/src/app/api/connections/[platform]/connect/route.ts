import * as z from 'zod/v4';
import { connectChatCookie } from '@/lib/connect-cookie';
import { isTrustedAuthorizeUrl, platformInput } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { callerFor } from '@/lib/hosted/mcp';
import { chatInWorkspace, isChatId } from '@/lib/store/pg-chats';
const input = z.object({ chatId: z.string().max(40).optional() }).strict();
/**
 * Starts the sign-in. The social server keeps the PKCE verifier and the state. This route only hands the browser the platform's URL.
 * With a `chatId` of a séance in this workspace it also remembers that séance in a short cookie, so the callback can return there.
 */
export function POST(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return route(req, async ({ body, viewer }) => {
    const p = platformInput.safeParse((await ctx.params).platform);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Unknown platform.');
    const b = input.safeParse(body ?? {});
    if (!b.success) return jsonError(400, 'INVALID_INPUT', 'Invalid request.');
    const c = callerFor(viewer);
    // Exact: the URL's `state` must reach the platform unchanged (redaction would replace it).
    const r = await c.call('social-studio', 'auth_begin', { platform: p.data }, { exact: true });
    if (!r.ok) return jsonError(r.error.code === 'AUTH_REQUIRED' ? 409 : 502, r.error.code, r.error.message);
    const url = String(r.data.authorize_url ?? '');
    if (!isTrustedAuthorizeUrl(url)) return jsonError(502, 'BAD_RESPONSE', 'The sign-in address was not one we trust.');
    const res = jsonOk({ authorizeUrl: url, expiresAt: r.data.expires_at });
    const chatId = b.data.chatId;
    if (isChatId(chatId) && (await chatInWorkspace(viewer.workspace.id, chatId))) res.headers.append('set-cookie', connectChatCookie(chatId));
    return res;
  }, { role: 'owner' });
}
