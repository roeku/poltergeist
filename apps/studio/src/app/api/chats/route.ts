import * as z from 'zod/v4';
import { getChannel } from '@/lib/channels';
import { createChat, listChats } from '@/lib/store/pg-chats';
import { jsonError, jsonOk, route } from '@/lib/security/http';
const createInput = z.object({ channelId: z.string().max(40).nullable().optional() }).strict();
export function GET(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ chats: await listChats(viewer.workspace.id) }));
}
/** A new séance, in a channel of this workspace or unsorted. */
export function POST(req: Request) {
  return route(req, async ({ body, viewer }) => {
    const p = createInput.safeParse(body ?? {});
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Invalid séance.');
    const channelId = p.data.channelId ?? null;
    if (channelId && !(await getChannel(viewer.workspace.id, channelId))) return jsonError(404, 'NOT_FOUND', 'Unknown channel.');
    return jsonOk({ id: await createChat(viewer.workspace.id, viewer.id, channelId) }, 201);
  });
}
