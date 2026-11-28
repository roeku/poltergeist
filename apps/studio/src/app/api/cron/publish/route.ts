import { cronAllowed } from '@/lib/cron-auth';
import { callerFor } from '@/lib/hosted/mcp';
import { runDue } from '@/lib/schedules';
import { jsonError, jsonOk } from '@/lib/security/http';

export const maxDuration = 300;

/**
 * Publishes due scheduled posts (Req 29.4). Vercel Cron calls it every 5 minutes with `Authorization: Bearer CRON_SECRET`.
 * Without a secret it refuses, except in local development from this machine (npm run dev:servers calls it every minute).
 */
export async function GET(req: Request): Promise<Response> {
  if (!cronAllowed(req)) return jsonError(401, 'UNAUTHENTICATED', 'Unauthorized.');
  return jsonOk(await runDue((workspaceId) => callerFor(workspaceId)));
}
