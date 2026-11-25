import { tiktokCreatorInfo } from '@/lib/drafts-api';
import { jsonError, reply, route, validDraftId } from '@/lib/draft-routes';
import { callerFor } from '@/lib/hosted/mcp';
type Ctx = { params: Promise<{ id: string }> };
/** The TikTok account a draft posts to and the settings it allows. The card shows them before the person approves. */
export function GET(req: Request, ctx: Ctx) {
  return route(req, async ({ viewer }) => {
    const { id } = await ctx.params;
    if (!validDraftId(id)) return jsonError(400, 'INVALID_INPUT', 'Not a draft id.');
    return reply(await tiktokCreatorInfo(callerFor(viewer), id), 'creator');
  });
}
