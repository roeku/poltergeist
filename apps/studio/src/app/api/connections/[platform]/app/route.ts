import { appInput, platformInput, studioCall } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { services } from '@/lib/services';

type Ctx = { params: Promise<{ platform: string }> };
/** The person's own developer app. The secret goes straight to the social server, which encrypts it. It is never logged or sent back. */
export function PUT(req: Request, ctx: Ctx) {
  return route(req, async ({ body }) => {
    const p = platformInput.safeParse((await ctx.params).platform);
    const a = appInput.safeParse(body);
    if (!p.success || !a.success) return jsonError(400, 'INVALID_INPUT', 'Send the client ID, and the client secret if the platform gave you one.');
    const s = services();
    await s.ready;
    const r = await studioCall(s.router, 'save_app_credentials', { platform: p.data, client_id: a.data.clientId, ...(a.data.clientSecret ? { client_secret: a.data.clientSecret } : {}) });
    return r.ok ? jsonOk({ setup: r.setup }) : jsonError(r.status, r.code, r.message);
  });
}
export function DELETE(req: Request, ctx: Ctx) {
  return route(req, async () => {
    const p = platformInput.safeParse((await ctx.params).platform);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Unknown platform.');
    const s = services();
    await s.ready;
    const r = await studioCall(s.router, 'clear_app_credentials', { platform: p.data });
    return r.ok ? jsonOk({ setup: r.setup }) : jsonError(r.status, r.code, r.message);
  });
}
