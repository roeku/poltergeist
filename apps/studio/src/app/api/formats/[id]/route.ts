import { deleteFormat, updateFormat } from '@/lib/formats';
import { formatInput } from '@/lib/formats-md';
import { jsonError, jsonOk, route } from '@/lib/security/http';

const status = { NOT_FOUND: 404, DUPLICATE: 409, BUILTIN: 409 } as const;

export function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = formatInput.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', p.error.issues.map((i) => `${i.path.join('.') || 'format'}: ${i.message}`).join('; '));
      const r = await updateFormat(viewer.workspace.id, (await ctx.params).id, p.data);
      return r.ok ? jsonOk({ format: r.format }) : jsonError(status[r.code], r.code, r.message);
    },
    { role: 'owner', maxBytes: 60_000 },
  );
}

export function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return route(
    req,
    async ({ viewer }) => {
      const r = await deleteFormat(viewer.workspace.id, (await ctx.params).id);
      return r.ok ? jsonOk({ ok: true }) : jsonError(status[r.code], r.code, r.message);
    },
    { role: 'owner' },
  );
}
