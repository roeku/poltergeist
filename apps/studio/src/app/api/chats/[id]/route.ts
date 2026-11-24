import * as z from 'zod/v4';
import { deleteChat, getChat, isChatId, updateChat } from '@/lib/store/pg-chats';
import { getChannel } from '@/lib/channels';
import { jsonError, jsonOk, route } from '@/lib/security/http';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => {
    const c = await getChat(viewer.workspace.id, id);
    return c ? jsonOk(c) : jsonError(404, 'NOT_FOUND', 'Unknown chat.');
  });
}

// The eve session cursor is small ({ sessionId, streamIndex }); anything bigger is not a cursor.
const patchInput = z
  .object({
    session: z.object({ sessionId: z.string().max(200), streamIndex: z.number().int().min(0) }).passthrough().nullable().optional(),
    title: z.string().max(200).optional(),
    /** Move the séance to a channel of this workspace, or to unsorted (null). */
    channelId: z.string().max(40).nullable().optional(),
  })
  .strict();

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(req, async ({ body, viewer }) => {
    const p = patchInput.safeParse(body);
    if (!isChatId(id) || !p.success) return jsonError(400, 'INVALID_INPUT', 'Invalid chat update.');
    if (p.data.channelId && !(await getChannel(viewer.workspace.id, p.data.channelId))) return jsonError(404, 'NOT_FOUND', 'Unknown channel.');
    return (await updateChat(viewer.workspace.id, id, p.data)) ? jsonOk({ ok: true }) : jsonError(404, 'NOT_FOUND', 'Unknown chat.');
  });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => {
    if (!isChatId(id)) return jsonError(400, 'BAD_REQUEST', 'Invalid chat id.');
    await deleteChat(viewer.workspace.id, id);
    return jsonOk({ ok: true });
  });
}
