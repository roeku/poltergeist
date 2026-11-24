import { revokeInvitation } from '@/lib/invitations';
import { jsonError, jsonOk, route } from '@/lib/security/http';
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => ((await revokeInvitation(viewer.workspace.id, id)) ? jsonOk({ ok: true }) : jsonError(404, 'NOT_FOUND', 'No pending invitation with that id.')), { role: 'owner' });
}
