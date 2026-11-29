import { proxyFor } from '@/lib/clip-spec-create';
import { getSpec } from '@/lib/clip-specs';
import { callerFor } from '@/lib/hosted/mcp';
import { jsonError, jsonOk, route } from '@/lib/security/http';
/**
 * Makes (or finds) the proxy footage for the clip's current range and says where it is, so the editor's preview can play it.
 * Editors may ask: it makes a file on the server host, so it needs the editor role.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => {
    const cur = await getSpec(viewer.workspace.id, id);
    if (!cur.ok) return jsonError(404, 'NOT_FOUND', 'Unknown clip.');
    const p = await proxyFor(callerFor(viewer.workspace.id), cur.spec.source.videoId, cur.spec.range.startS, cur.spec.range.endS);
    if (!p.ok) return jsonError(502, p.code, p.message);
    return jsonOk({ proxy: p.proxy, rev: cur.spec.rev });
  });
}
