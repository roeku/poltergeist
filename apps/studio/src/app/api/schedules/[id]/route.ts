import { cancelSchedule } from '@/lib/schedules';
import { jsonError, jsonOk, route } from '@/lib/security/http';
/** Cancels a schedule that has not started. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => ((await cancelSchedule(viewer.workspace.id, id)) ? jsonOk({ ok: true }) : jsonError(409, 'NOT_CANCELLABLE', 'That schedule already ran or was cancelled.')), { role: 'publisher' });
}
