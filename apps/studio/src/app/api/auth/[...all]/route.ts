import { toNextJsHandler } from 'better-auth/next-js';
import { auth, authConfigured } from '@/lib/auth';
import { getDb } from '@/lib/db/client';

const handler = toNextJsHandler(auth);

async function guarded(req: Request, fn: (r: Request) => Promise<Response>): Promise<Response> {
  if (!authConfigured()) return Response.json({ error: { code: 'AUTH_NOT_CONFIGURED', message: 'Sign-in is not configured on this Studio.' } }, { status: 503 });
  await getDb();
  return fn(req);
}

export const GET = (req: Request) => guarded(req, handler.GET);
export const POST = (req: Request) => guarded(req, handler.POST);
