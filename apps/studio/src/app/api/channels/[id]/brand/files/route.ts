import { addFile, MAX_FONT_BYTES } from '@/lib/brand';
import { BRAND_FILE_KINDS, type BrandFileKind } from '@/lib/db/schema';
import { guardRequest } from '@/lib/security/guard';
import { jsonError, jsonOk, requireRole, requireViewer } from '@/lib/security/http';
type Ctx = { params: Promise<{ id: string }> };
/**
 * Uploads one logo or font for a channel: the raw file as the body, `?kind=logo|font&name=...`. Owners only. The bytes are
 * identified by their signature; the content type the browser sends is not trusted.
 */
export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const blocked = guardRequest(req);
  if (blocked) return blocked;
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  const forbidden = requireRole(viewer, 'owner');
  if (forbidden) return forbidden;
  const url = new URL(req.url);
  const kind = url.searchParams.get('kind') as BrandFileKind | null;
  if (!kind || !BRAND_FILE_KINDS.includes(kind)) return jsonError(400, 'INVALID_INPUT', 'kind must be logo or font.');
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > MAX_FONT_BYTES) return jsonError(413, 'TOO_LARGE', 'That file is too large.');
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (bytes.length > MAX_FONT_BYTES) return jsonError(413, 'TOO_LARGE', 'That file is too large.');
  const r = await addFile(viewer.workspace.id, id, kind, url.searchParams.get('name') ?? kind, bytes, viewer.id);
  if (!r.ok) return jsonError(r.code === 'NOT_FOUND' ? 404 : r.code === 'LIMIT' ? 409 : 400, r.code, r.message);
  return jsonOk({ file: r.file }, 201);
}
