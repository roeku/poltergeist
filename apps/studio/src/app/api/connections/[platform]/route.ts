import { platformInput } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { services } from '@/lib/services';

export function DELETE(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return route(req, async () => {
    const p = platformInput.safeParse((await ctx.params).platform);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Unknown platform.');
    const s = services();
    await s.ready;
    const r = await s.router.call('social-studio', 'disconnect', { platform: p.data });
    return r.ok ? jsonOk({ platform: p.data, revoked: r.data.revoked === true }) : jsonError(502, r.error.code, r.error.message);
  });
}
