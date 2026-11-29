import { brandView, saveKit } from '@/lib/brand';
import { getChannel } from '@/lib/channels';
import { jsonError, jsonOk, route } from '@/lib/security/http';
type Ctx = { params: Promise<{ id: string }> };
/** The channel's brand kit, its uploaded files (names only) and the library videos usable as intro or outro. Any member can read. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => ((await getChannel(viewer.workspace.id, id)) ? jsonOk(await brandView(viewer.workspace.id, id)) : jsonError(404, 'NOT_FOUND', 'Unknown channel.')));
}
/** Saving the kit is a channel edit: owners only (Req 28.5). */
export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(
    req,
    async ({ body, viewer }) => {
      const r = await saveKit(viewer.workspace.id, id, body, viewer.id);
      if (!r.ok) return jsonError(r.code === 'NOT_FOUND' ? 404 : 400, r.code, r.message);
      return jsonOk(await brandView(viewer.workspace.id, id));
    },
    { role: 'owner', maxBytes: 20_000 },
  );
}
