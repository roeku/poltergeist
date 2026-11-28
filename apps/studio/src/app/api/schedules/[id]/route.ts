import * as z from 'zod/v4';
import { callerFor } from '@/lib/hosted/mcp';
import { cancelSchedule, reschedule } from '@/lib/schedules';
import { jsonError, jsonOk, route } from '@/lib/security/http';

/** Cancels a schedule that has not started. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => ((await cancelSchedule(viewer.workspace.id, id)) ? jsonOk({ ok: true }) : jsonError(409, 'NOT_CANCELLABLE', 'That schedule already ran or was cancelled.')), { role: 'publisher' });
}

const moveInput = z.object({ publishAt: z.iso.datetime({ offset: true }) }).strict();

/** Moves a schedule that has not started to another time. Publishers only. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(
    req,
    async ({ body, viewer }) => {
      const p = moveInput.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Pick a date and time.');
      const r = await reschedule(callerFor(viewer), viewer.workspace.id, id, new Date(p.data.publishAt));
      return r.ok ? jsonOk({ schedule: r.schedule }) : jsonError(r.status, r.code, r.message);
    },
    { role: 'publisher' },
  );
}
