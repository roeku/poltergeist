import { createHash, timingSafeEqual } from 'node:crypto';
import { localModeAllowed } from './viewer.ts';

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/**
 * Whether a request to a cron route may run. Vercel Cron sends `Authorization: Bearer CRON_SECRET`. Without a secret the
 * routes refuse, except in local development from this machine.
 */
export function cronAllowed(req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  const secret = env.CRON_SECRET ?? '';
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const host = (req.headers.get('host') ?? '').replace(/:\d+$/, '').toLowerCase();
  return secret.length >= 16 ? Boolean(given) && same(given, secret) : localModeAllowed() && LOOPBACK.has(host);
}
