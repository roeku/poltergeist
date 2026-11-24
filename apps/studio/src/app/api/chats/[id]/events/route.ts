import * as z from 'zod/v4';
import { appendEvents, isChatId, MAX_EVENT_BYTES, MAX_EVENTS_PER_WRITE } from '@/lib/store/pg-chats';
import { jsonError, jsonOk, route } from '@/lib/security/http';

const input = z.object({ events: z.array(z.object({ index: z.number().int().min(0).max(1_000_000), event: z.record(z.string(), z.unknown()) })).max(MAX_EVENTS_PER_WRITE) }).strict();

/** Saves the session's stream events in order, so the chat renders at once after a reload (Req 23.2). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!isChatId(id) || !p.success) return jsonError(400, 'INVALID_INPUT', 'Invalid events.');
      return (await appendEvents(viewer.workspace.id, id, p.data.events)) ? jsonOk({ ok: true }) : jsonError(404, 'NOT_FOUND', 'Unknown chat.');
    },
    { maxBytes: MAX_EVENT_BYTES * 4 },
  );
}
