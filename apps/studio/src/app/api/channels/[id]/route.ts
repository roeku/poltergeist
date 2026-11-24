import { channelPatch, deleteChannel, getChannel, updateChannel } from '@/lib/channels';
import { jsonError, jsonOk, route } from '@/lib/security/http';
type Ctx = { params: Promise<{ id: string }> };
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => {
    const c = await getChannel(viewer.workspace.id, id);
    return c ? jsonOk({ channel: c }) : jsonError(404, 'NOT_FOUND', 'Unknown channel.');
  });
}
export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(
    req,
    async ({ body, viewer }) => {
      const p = channelPatch.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', p.error.issues.map((i) => `${i.path.join('.') || 'channel'}: ${i.message}`).join('; '));
      const r = await updateChannel(viewer.workspace.id, id, p.data);
      return r.ok ? jsonOk({ channel: r.channel }) : jsonError(r.code === 'NOT_FOUND' ? 404 : 409, r.code, r.message);
    },
    { role: 'owner', maxBytes: 60_000 },
  );
}
/** Its séances stay, unsorted. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => ((await deleteChannel(viewer.workspace.id, id)) ? jsonOk({ ok: true }) : jsonError(404, 'NOT_FOUND', 'Unknown channel.')), { role: 'owner' });
}
