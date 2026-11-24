import { ACCOUNT_ID_RE, platformInput } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { callerFor } from '@/lib/hosted/mcp';
/** Disconnects one account of a platform (?account=acct_...). Owners only. */
export function DELETE(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return route(req, async ({ viewer }) => {
    const p = platformInput.safeParse((await ctx.params).platform);
    const account = new URL(req.url).searchParams.get('account') ?? '';
    if (!p.success || !ACCOUNT_ID_RE.test(account)) return jsonError(400, 'INVALID_INPUT', 'Name the account to disconnect.');
    const r = await callerFor(viewer).call('social-studio', 'disconnect', { account_id: account });
    if (!r.ok) return jsonError(r.error.code === 'NOT_FOUND' ? 404 : 502, r.error.code, r.error.message);
    return jsonOk({ platform: p.data, accountId: account, revoked: r.data.revoked === true });
  }, { role: 'owner' });
}
