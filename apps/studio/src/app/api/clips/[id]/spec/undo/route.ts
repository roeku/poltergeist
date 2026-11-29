import * as z from 'zod/v4';
import { undoSpec } from '@/lib/clip-specs';
import { jsonError, route } from '@/lib/security/http';
import { specResponse } from '@/lib/clip-specs-http';
const body = z.object({ base_rev: z.number().int().min(1) }).strict();
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(req, async ({ body: raw, viewer }) => {
    const p = body.safeParse(raw);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'base_rev is required.');
    return specResponse(await undoSpec(viewer.workspace.id, viewer.id, id, p.data.base_rev, 'user'));
  });
}
