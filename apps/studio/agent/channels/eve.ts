/**
 * Who may call the agent from the browser (design 14.4). The agent process has no database access: it asks the Studio's
 * Better Auth session endpoint, forwarding the caller's cookie. In local development without sign-in, `localDev()` admits
 * the single local user. In production without sign-in nothing is admitted (eve answers 401).
 */
import '../lib/env.ts';
import { type AuthFn, localDev } from 'eve/channels/auth';
import { eveChannel } from 'eve/channels/eve';

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function studioOrigin(): string | null {
  const raw = process.env.POLTERGEIST_PUBLIC_ORIGIN || process.env.BETTER_AUTH_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');
  return raw ? raw.replace(/\/$/, '') : null;
}

const betterAuthSession: AuthFn<Request> = async (request) => {
  const origin = studioOrigin();
  const cookie = request.headers.get('cookie');
  if (!origin || !cookie || !process.env.BETTER_AUTH_SECRET) return null;
  const res = await fetch(`${origin}/api/auth/get-session`, { headers: { cookie }, redirect: 'manual', cache: 'no-store' });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => null)) as { user?: { id?: string; email?: string; name?: string } } | null;
  const id = body?.user?.id;
  if (!id || !USER_ID_RE.test(id)) return null;
  return {
    authenticator: 'better-auth',
    issuer: 'poltergeist',
    principalId: id,
    principalType: 'user',
    subject: body.user?.email ?? id,
    attributes: { email: body.user?.email ?? '', name: body.user?.name ?? '' },
  };
};

export default eveChannel({
  auth: [betterAuthSession, localDev()],
  // Videos go to Vercel Blob first; messages carry the upload URL, never the bytes.
  uploadPolicy: 'disabled',
});
