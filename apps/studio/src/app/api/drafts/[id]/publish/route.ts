import { publishApproved } from '@/lib/drafts-api';
import { jsonError, reply, route, validDraftId } from '@/lib/draft-routes';
import { services } from '@/lib/services';

/** The server still refuses unless the draft is APPROVED, so this button cannot skip the approval step. */
export function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return route(req, async () => {
    const { id } = await ctx.params;
    if (!validDraftId(id)) return jsonError(400, 'INVALID_INPUT', 'Not a draft id.');
    const s = services();
    await s.ready;
    return reply(await publishApproved(s.router, id), 'post');
  });
}
