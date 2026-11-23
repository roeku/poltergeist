import { requireViewer } from '@/lib/security/http';
import { serveClip } from '@/lib/clips/serve';
import { outputDir } from '@/lib/paths';

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(req: Request, ctx: Ctx) {
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  return serveClip(req, (await ctx.params).path, outputDir());
}

export async function HEAD(req: Request, ctx: Ctx) {
  const viewer = await requireViewer(req);
  if (viewer instanceof Response) return viewer;
  return serveClip(req, (await ctx.params).path, outputDir());
}
