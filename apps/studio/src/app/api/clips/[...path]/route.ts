import { serveClip } from '@/lib/clips/serve';
import { outputDir } from '@/lib/paths';

type Ctx = { params: Promise<{ path: string[] }> };

export async function GET(req: Request, ctx: Ctx) {
  return serveClip(req, (await ctx.params).path, outputDir());
}

export async function HEAD(req: Request, ctx: Ctx) {
  return serveClip(req, (await ctx.params).path, outputDir());
}
