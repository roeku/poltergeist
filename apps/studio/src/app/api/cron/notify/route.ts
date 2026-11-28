import { cronAllowed } from '@/lib/cron-auth';
import { callerFor } from '@/lib/hosted/mcp';
import { runNotifications } from '@/lib/notifications';
import { jsonError, jsonOk } from '@/lib/security/http';

export const maxDuration = 300;

/** Emails members about drafts waiting for approval, failed scheduled posts and accounts to reconnect. Vercel Cron, every 10 minutes. */
export async function GET(req: Request): Promise<Response> {
  if (!cronAllowed(req)) return jsonError(401, 'UNAUTHENTICATED', 'Unauthorized.');
  return jsonOk(await runNotifications({ callerFor: (ws) => callerFor(ws) }));
}
