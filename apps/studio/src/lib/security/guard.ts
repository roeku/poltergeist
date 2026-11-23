/**
 * Request guard for the local Studio API (Req 16.1, 16.2).
 *
 * The server only listens on loopback, but any web page the user has open can still send requests to 127.0.0.1.
 * Three checks stop that:
 *  - Host must be a loopback name (blocks DNS rebinding, where an attacker's domain resolves to 127.0.0.1).
 *  - Mutating requests must carry `x-poltergeist: 1`. A cross-site page cannot set a custom header without a CORS preflight, and we never answer one.
 *  - If the browser sends Origin or Sec-Fetch-Site, they must say same-origin.
 */

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Loopback plus the hosted Studio's own names (public origin, Better Auth URL, Vercel deployment URLs). */
export function allowedHosts(extra: string[] = []): Set<string> {
  const names = [process.env.POLTERGEIST_PUBLIC_ORIGIN, process.env.BETTER_AUTH_URL, process.env.VERCEL_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_BRANCH_URL]
    .filter((v): v is string => Boolean(v))
    .map((v) => {
      try {
        return new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).hostname.toLowerCase();
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  return new Set([...LOOPBACK, ...names, ...extra.map((h) => h.toLowerCase())]);
}
export const CSRF_HEADER = 'x-poltergeist';

function deny(status: number, code: string, message: string): Response {
  return Response.json({ error: { code, message } }, { status, headers: { 'cache-control': 'no-store' } });
}

function hostname(hostHeader: string): string {
  const m = /^(\[[^\]]+\]|[^:]+)(?::\d+)?$/.exec(hostHeader.trim());
  return (m?.[1] ?? '').toLowerCase();
}

export function guardRequest(req: Request, opts: { mutating?: boolean; extraHosts?: string[] } = {}): Response | null {
  const mutating = opts.mutating ?? !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const host = req.headers.get('host') ?? '';
  if (!allowedHosts(opts.extraHosts).has(hostname(host))) return deny(403, 'FORBIDDEN_HOST', 'This API does not answer on this host name.');

  const site = req.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return deny(403, 'FORBIDDEN_ORIGIN', 'Cross-site requests are not allowed.');

  const origin = req.headers.get('origin');
  if (origin) {
    let originHost = '';
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return deny(403, 'FORBIDDEN_ORIGIN', 'Invalid Origin header.');
    }
    if (originHost !== host.toLowerCase()) return deny(403, 'FORBIDDEN_ORIGIN', 'Cross-origin requests are not allowed.');
  }

  if (mutating && req.headers.get(CSRF_HEADER) !== '1') return deny(403, 'MISSING_HEADER', `Missing ${CSRF_HEADER} header.`);
  return null;
}

/**
 * The OAuth callback is a top-level navigation that the platform redirects the browser to, so it is cross-site by nature and carries
 * no custom header. Only the Host check applies. The state and PKCE checks inside the social server are what make the callback safe.
 */
export function guardHostOnly(req: Request): Response | null {
  const host = req.headers.get('host') ?? '';
  return allowedHosts().has(hostname(host)) ? null : deny(403, 'FORBIDDEN_HOST', 'This API does not answer on this host name.');
}
