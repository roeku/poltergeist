import { createChat, listChats } from '@/lib/store/chats';
import { studioDb } from '@/lib/store/db';
import { jsonOk, route } from '@/lib/security/http';

export function GET(req: Request) {
  return route(req, () => jsonOk({ chats: listChats(studioDb()) }));
}

export function POST(req: Request) {
  return route(req, () => jsonOk({ id: createChat(studioDb()) }, 201));
}
