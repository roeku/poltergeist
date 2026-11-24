import * as z from 'zod/v4';
import { ROLES } from '@/lib/db/schema';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { removeMember, setMemberRole, WORKSPACE_ID_RE } from '@/lib/workspaces';
const roleInput = z.object({ role: z.enum(ROLES) }).strict();
type Ctx = { params: Promise<{ userId: string }> };
const status = { NOT_FOUND: 404, LAST_OWNER: 409, PERSONAL: 409 } as const;
/** Owners change a member's role. */
export async function PATCH(req: Request, ctx: Ctx) {
  const { userId } = await ctx.params;
  return route(
    req,
    async ({ body, viewer }) => {
      const p = roleInput.safeParse(body);
      if (!p.success || !WORKSPACE_ID_RE.test(userId)) return jsonError(400, 'INVALID_INPUT', 'Pick viewer, editor, publisher or owner.');
      const r = await setMemberRole(viewer.workspace.id, userId, p.data.role);
      return r.ok ? jsonOk({ ok: true }) : jsonError(status[r.code], r.code, r.message);
    },
    { role: 'owner' },
  );
}
/** Owners remove anyone; any member may leave. */
export async function DELETE(req: Request, ctx: Ctx) {
  const { userId } = await ctx.params;
  return route(
    req,
    async ({ viewer }) => {
      if (!WORKSPACE_ID_RE.test(userId)) return jsonError(400, 'INVALID_INPUT', 'Unknown member.');
      if (userId !== viewer.id && viewer.workspace.role !== 'owner') return jsonError(403, 'FORBIDDEN', 'Only an owner can remove other members.');
      const r = await removeMember(viewer.workspace.id, userId);
      return r.ok ? jsonOk({ ok: true }) : jsonError(status[r.code], r.code, r.message);
    },
    { role: 'viewer' },
  );
}
