import { modeInput, platformInput, studioCall } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { callerFor } from '@/lib/hosted/mcp';

/** The person's choice to keep simulating a connected platform. Only this route can change it; the agent has no tool for it. */
export function PUT(req: Request, ctx: { params: Promise<{ platform: string }> }) {
  return route(req, async ({ body, viewer }) => {
    const p = platformInput.safeParse((await ctx.params).platform);
    const m = modeInput.safeParse(body);
    if (!p.success || !m.success) return jsonError(400, 'INVALID_INPUT', 'Send { simulate: true | false }.');
    const c = callerFor(viewer);
    const r = await studioCall(c, 'set_simulation', { platform: p.data, simulate: m.data.simulate });
    return r.ok ? jsonOk({ setup: r.setup }) : jsonError(r.status, r.code, r.message);
  }, { role: 'owner' });
}
