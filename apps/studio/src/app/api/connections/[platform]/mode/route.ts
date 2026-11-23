import { modeInput, platformInput, studioCall } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { services } from '@/lib/services';

/** The person's choice to keep simulating a connected platform. Only this route can change it; the agent has no tool for it. */
export function PUT(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return route(req, async ({ body }) => {
    const p = platformInput.safeParse((await ctx.params).platform);
    const m = modeInput.safeParse(body);
    if (!p.success || !m.success) return jsonError(400, 'INVALID_INPUT', 'Send { simulate: true | false }.');
    const s = services();
    await s.ready;
    const r = await studioCall(s.router, 'set_simulation', { platform: p.data, simulate: m.data.simulate });
    return r.ok ? jsonOk({ setup: r.setup }) : jsonError(r.status, r.code, r.message);
  });
}
