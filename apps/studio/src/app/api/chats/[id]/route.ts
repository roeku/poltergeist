import { deleteChat, isValidChatId } from '@/lib/store/chats';
import { studioDb } from '@/lib/store/db';
import { jsonError, jsonOk, route } from '@/lib/security/http';

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(req, () => {
    if (!isValidChatId(id)) return jsonError(400, 'BAD_REQUEST', 'Invalid chat id.');
    deleteChat(studioDb(), id);
    return jsonOk({ ok: true });
  });
}
