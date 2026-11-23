import { editDraft, editInput, readDraft } from '@/lib/drafts-api';
import { jsonError, reply, route, validDraftId } from '@/lib/draft-routes';
import { callerFor } from '@/lib/hosted/mcp';
import { outputDir } from '@/lib/paths';

type Ctx = { params: Promise<{ id: string }> };
export function GET(req: Request, ctx: Ctx) {
  return route(req, async ({ viewer }) => {
    const { id } = await ctx.params;
    if (!validDraftId(id)) return jsonError(400, 'INVALID_INPUT', 'Not a draft id.');
    const c = callerFor(viewer);
    return reply(await readDraft(c, id, outputDir()), 'draft');
  });
}
export function PATCH(req: Request, ctx: Ctx) {
  return route(req, async ({ body, viewer }) => {
    const { id } = await ctx.params;
    const p = editInput.safeParse(body);
    if (!validDraftId(id) || !p.success || Object.keys(p.data).length === 0) return jsonError(400, 'INVALID_INPUT', 'Send at least one valid field to change.');
    const c = callerFor(viewer);
    return reply(await editDraft(c, id, p.data, outputDir()), 'draft');
  });
}
