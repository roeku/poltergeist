import { assetPatch, patchAsset } from '@/lib/library';
import { jsonError, jsonOk, route } from '@/lib/security/http';

/** Rename an item or set its tags. Editors and up. */
export function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = assetPatch.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', p.error.issues.map((i) => `${i.path.join('.') || 'item'}: ${i.message}`).join('; '));
      const r = await patchAsset(viewer.workspace.id, (await ctx.params).id, p.data);
      return r.ok ? jsonOk({ asset: r.asset }) : jsonError(404, 'NOT_FOUND', 'No such library item.');
    },
    { maxBytes: 5_000 },
  );
}
