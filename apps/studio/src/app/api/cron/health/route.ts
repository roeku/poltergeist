import { cronAllowed } from '@/lib/cron-auth';
import { runHostCheck } from '@/lib/host-health';
import { jsonError, jsonOk } from '@/lib/security/http';

export const maxDuration = 60;

/** Checks the four servers on the server host and emails the owners when they stop answering. Vercel Cron, every 5 minutes. */
export async function GET(req: Request): Promise<Response> {
  if (!cronAllowed(req)) return jsonError(401, 'UNAUTHENTICATED', 'Unauthorized.');
  return jsonOk(await runHostCheck());
}
