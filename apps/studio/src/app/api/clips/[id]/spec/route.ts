import * as z from 'zod/v4';
import { specResponse } from '@/lib/clip-specs-http';
import { editSpec, getSpec } from '@/lib/clip-specs';
import { jsonError, route } from '@/lib/security/http';
type Ctx = { params: Promise<{ id: string }> };
/** The current revision of a clip's spec and its history. Any member of the workspace can read it. */
export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(req, async ({ viewer }) => specResponse(await getSpec(viewer.workspace.id, id, Number(new URL(req.url).searchParams.get('rev')) || undefined)));
}
const body = z.object({ base_rev: z.number().int().min(1), ops: z.array(z.record(z.string(), z.unknown())).min(1).max(50) }).strict();
/** Applies edit ops to the revision the editor was looking at (Req 24.7). The ops are checked here, whatever the browser says they are. */
export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  return route(
    req,
    async ({ body: raw, viewer }) => {
      const p = body.safeParse(raw);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', p.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
      return specResponse(await editSpec(viewer.workspace.id, viewer.id, id, p.data.base_rev, p.data.ops, 'user'));
    },
    { maxBytes: 400_000 },
  );
}
