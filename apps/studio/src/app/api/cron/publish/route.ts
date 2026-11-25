import { createHash, timingSafeEqual } from 'node:crypto';
import { callerFor } from '@/lib/hosted/mcp';
import { runDue } from '@/lib/schedules';
import { jsonError, jsonOk } from '@/lib/security/http';
import { localModeAllowed } from '@/lib/viewer';
export const maxDuration = 300;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
/**
 * Publishes due scheduled posts (Req 29.4). Vercel Cron calls it every 5 minutes with `Authorization: Bearer CRON_SECRET`.
 * Without a secret it refuses, except in local development from this machine (npm run dev:servers calls it every minute).
 */
export async function GET(req: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET ?? '';
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const host = (req.headers.get('host') ?? '').replace(/:\d+$/, '').toLowerCase();
  const allowed = secret.length >= 16 ? Boolean(given) && same(given, secret) : localModeAllowed() && LOOPBACK.has(host);
  if (!allowed) return jsonError(401, 'UNAUTHENTICATED', 'Unauthorized.');
  return jsonOk(await runDue((workspaceId) => callerFor(workspaceId)));
}
