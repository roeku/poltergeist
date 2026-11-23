import { editDraft, editInput, readDraft } from '@/lib/drafts-api';
import { jsonError, reply, route, validDraftId } from '@/lib/draft-routes';
import { services } from '@/lib/services';
import { outputDir } from '@/lib/paths';

type Ctx = { params: Promise<{ id: string }> };
export function GET(req: Request, ctx: Ctx) {
  return route(req, async () => {
    const { id } = await ctx.params;
    if (!validDraftId(id)) return jsonError(400, 'INVALID_INPUT', 'Not a draft id.');
    const s = services();
    await s.ready;
    return reply(await readDraft(s.router, id, outputDir()), 'draft');
  });
}
export function PATCH(req: Request, ctx: Ctx) {
  return route(req, async ({ body }) => {
    const { id } = await ctx.params;
    const p = editInput.safeParse(body);
    if (!validDraftId(id) || !p.success || Object.keys(p.data).length === 0) return jsonError(400, 'INVALID_INPUT', 'Send at least one valid field to change.');
    const s = services();
    await s.ready;
    return reply(await editDraft(s.router, id, p.data, outputDir()), 'draft');
  });
}
