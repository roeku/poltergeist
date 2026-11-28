import * as z from 'zod/v4';
import { callerFor } from '@/lib/hosted/mcp';
import { plannedPosts, scheduleDraft, scheduleFor } from '@/lib/schedules';
import { jsonError, jsonOk, route } from '@/lib/security/http';
const DRAFT_ID = /^d_[0-9a-f]{10}$/;
const input = z.object({ draftId: z.string().regex(DRAFT_ID), publishAt: z.iso.datetime({ offset: true }) }).strict();
/** With ?draft=: that draft's schedule. Without: everything planned in the workspace (the schedule page). */
export function GET(req: Request) {
  return route(req, async ({ viewer }) => {
    const draft = new URL(req.url).searchParams.get('draft');
    if (draft === null) return jsonOk({ posts: await plannedPosts(callerFor(viewer), viewer.workspace.id), canEdit: viewer.workspace.role === 'publisher' || viewer.workspace.role === 'owner' });
    if (!DRAFT_ID.test(draft)) return jsonError(400, 'INVALID_INPUT', 'Not a draft id.');
    return jsonOk({ schedule: await scheduleFor(viewer.workspace.id, draft) });
  });
}
/** Schedules an approved draft (Req 29.4). Publishers only, like publishing now. */
export function POST(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Pick a date and time.');
      const r = await scheduleDraft(callerFor(viewer), viewer.workspace.id, viewer.id, p.data.draftId, new Date(p.data.publishAt));
      return r.ok ? jsonOk({ schedule: r.schedule }, 201) : jsonError(r.status, r.code, r.message);
    },
    { role: 'publisher' },
  );
}
