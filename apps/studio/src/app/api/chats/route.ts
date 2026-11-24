import { createChat, listChats } from '@/lib/store/pg-chats';
import { jsonOk, route } from '@/lib/security/http';

export function GET(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ chats: await listChats(viewer.workspace.id) }));
}

export function POST(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ id: await createChat(viewer.workspace.id, viewer.id) }, 201));
}
