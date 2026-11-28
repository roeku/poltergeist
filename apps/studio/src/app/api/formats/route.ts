import { createFormat, listFormats } from '@/lib/formats';
import { formatInput } from '@/lib/formats-md';
import { jsonError, jsonOk, route } from '@/lib/security/http';

/** The workspace's formats. Owners add new ones. */
export function GET(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ formats: await listFormats(viewer.workspace.id), canEdit: viewer.workspace.role === 'owner' }));
}

export function POST(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = formatInput.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', p.error.issues.map((i) => `${i.path.join('.') || 'format'}: ${i.message}`).join('; '));
      const r = await createFormat(viewer.workspace.id, p.data, viewer.id);
      return r.ok ? jsonOk({ format: r.format }, 201) : jsonError(409, r.code, r.message);
    },
    { role: 'owner', maxBytes: 60_000 },
  );
}
