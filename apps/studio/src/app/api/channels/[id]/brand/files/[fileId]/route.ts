import { removeFile } from '@/lib/brand';
import { jsonError, jsonOk, route } from '@/lib/security/http';
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string; fileId: string }> }) {
  const { id, fileId } = await ctx.params;
  return route(req, async ({ viewer }) => ((await removeFile(viewer.workspace.id, id, fileId)) ? jsonOk({ ok: true }) : jsonError(404, 'NOT_FOUND', 'Unknown file.')), { role: 'owner' });
}
