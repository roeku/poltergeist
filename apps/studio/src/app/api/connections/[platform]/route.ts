import { platformInput } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { callerFor } from '@/lib/hosted/mcp';

export function DELETE(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return route(req, async ({ viewer }) => {
    const p = platformInput.safeParse((await ctx.params).platform);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Unknown platform.');
    const c = callerFor(viewer);
    const r = await c.call('social-studio', 'disconnect', { platform: p.data });
    return r.ok ? jsonOk({ platform: p.data, revoked: r.data.revoked === true }) : jsonError(502, r.error.code, r.error.message);
  }, { role: 'owner' });
}
