import { publishApproved } from '@/lib/drafts-api';
import { jsonError, reply, route, validDraftId } from '@/lib/draft-routes';
import { callerFor } from '@/lib/hosted/mcp';

/** The server still refuses unless the draft is APPROVED, so this button cannot skip the approval step. */
export function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return route(req, async ({ viewer }) => {
    const { id } = await ctx.params;
    if (!validDraftId(id)) return jsonError(400, 'INVALID_INPUT', 'Not a draft id.');
    const c = callerFor(viewer);
    return reply(await publishApproved(c, id), 'post');
  }, { role: 'publisher' });
}
