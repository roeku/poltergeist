/**
 * Guard for /api/internal/*, which only the eve agent's own code calls (design 14.1). The agent process has no database,
 * so it asks the Studio for a user's data here. Requests must carry POLTERGEIST_INTERNAL_TOKEN and the user id the eve
 * session runs as. Without a token, only local development is served, only for the `local` user, only on loopback.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { localModeAllowed } from '../viewer.ts';
import { jsonError } from './http.ts';

export const INTERNAL_USER_HEADER = 'x-poltergeist-user';
const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}

export interface InternalCaller {
  userId: string;
  mode: 'session' | 'local';
}

export function requireInternal(req: Request): InternalCaller | Response {
  if (req.headers.get('origin') || req.headers.get('sec-fetch-site')) return jsonError(403, 'FORBIDDEN', 'Not available to browsers.');
  const userId = req.headers.get(INTERNAL_USER_HEADER) ?? '';
  if (!USER_ID_RE.test(userId)) return jsonError(401, 'UNAUTHENTICATED', 'User required.');
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN ?? '';
  if (token.length >= 32) {
    const auth = req.headers.get('authorization') ?? '';
    const given = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!given || !same(given, token)) return jsonError(401, 'UNAUTHENTICATED', 'Unauthorized.');
    return { userId, mode: userId === 'local' && localModeAllowed() ? 'local' : 'session' };
  }
  const host = (req.headers.get('host') ?? '').replace(/:\d+$/, '').toLowerCase();
  if (localModeAllowed() && LOOPBACK.has(host) && userId === 'local') return { userId, mode: 'local' };
  return jsonError(401, 'UNAUTHENTICATED', 'Unauthorized.');
}
