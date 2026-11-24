import { jobForWorkspace, publicJob } from '@/lib/jobs/store';
import { jsonError, jsonOk, route } from '@/lib/security/http';

/** A job's state for its owner's cards (Req 26.2). Another user's job id answers 404. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => {
    const row = await jobForWorkspace(viewer.workspace.id, id);
    return row ? jsonOk(publicJob(row)) : jsonError(404, 'NOT_FOUND', 'Unknown job.');
  });
}
