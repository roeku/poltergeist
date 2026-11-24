import { proxyClipFile } from '@/lib/hosted/files';
import { requireViewer } from '@/lib/security/http';

type Ctx = { params: Promise<{ path: string[] }> };

/** One of the viewer's clips, caption files or frames, streamed from the server host with Range (Req 8.2, 8.3, 20.4). */
async function serve(req: Request, ctx: Ctx): Promise<Response> {
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  return proxyClipFile(req, viewer.workspace.id, (await ctx.params).path);
}

export const GET = serve;
export const HEAD = serve;
