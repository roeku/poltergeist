import * as z from 'zod/v4';
import type { Caller as HostedCaller } from './hosted/mcp.ts';

type Caller = Pick<HostedCaller, 'call'>;
export const platformInput = z.enum(['x', 'youtube']);
export type Platform = z.infer<typeof platformInput>;

export interface PlatformSetup {
  platform: Platform;
  /** False for X while live X posting is off. */
  available: boolean;
  /** env: environment variables; saved: the person's own app; bundled: the app that ships with Poltergeist. */
  app: { source: 'env' | 'saved' | 'bundled' | 'none'; clientIdHint: string | null; hasSecret: boolean };
  account: { state: 'connected' | 'NEEDS_REAUTH' | null; handle: string | null };
  /** The person chose to keep simulating this platform. */
  simulate: boolean;
  /** POLTERGEIST_DRY_RUN or demo mode: nothing can go live. */
  forcedSimulation: boolean;
  /** Posts on this platform go out for real right now. */
  live: boolean;
  redirectUri: string;
}
export type SetupResult = { ok: true; demo: boolean; platforms: PlatformSetup[] } | { ok: false; status: number; code: string; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function toSetup(d: Record<string, unknown>): PlatformSetup {
  const app = isObj(d.app) ? d.app : {};
  const acct = isObj(d.account) ? d.account : {};
  return {
    platform: d.platform === 'youtube' ? 'youtube' : 'x',
    available: d.available === true,
    app: { source: app.source === 'env' || app.source === 'saved' || app.source === 'bundled' ? app.source : 'none', clientIdHint: typeof app.client_id_hint === 'string' ? app.client_id_hint : null, hasSecret: app.has_secret === true },
    account: { state: acct.state === 'connected' || acct.state === 'NEEDS_REAUTH' ? acct.state : null, handle: typeof acct.handle === 'string' ? acct.handle : null },
    simulate: d.simulate === true,
    forcedSimulation: d.forced_simulation === true,
    live: d.live === true,
    redirectUri: typeof d.redirect_uri === 'string' ? d.redirect_uri : '',
  };
}

const STATUS: Record<string, number> = { INVALID_INPUT: 400, AUTH_REQUIRED: 409, SERVER_UNAVAILABLE: 503 };

/** Platform setup as the studio-role server sees it. It never contains a secret, only whether one is saved. */
export async function setupStatus(router: Caller): Promise<SetupResult> {
  const r = await router.call('social-studio', 'setup_status', {});
  if (!r.ok) return { ok: false, status: STATUS[r.error.code] ?? 502, code: r.error.code, message: r.error.message };
  return { ok: true, demo: r.data.demo === true, platforms: (Array.isArray(r.data.platforms) ? r.data.platforms : []).filter(isObj).map(toSetup) };
}

export async function studioCall(router: Caller, tool: string, args: Record<string, unknown>): Promise<{ ok: true; setup: PlatformSetup } | { ok: false; status: number; code: string; message: string }> {
  const r = await router.call('social-studio', tool, args);
  if (!r.ok) return { ok: false, status: STATUS[r.error.code] ?? 502, code: r.error.code, message: r.error.message };
  return { ok: true, setup: toSetup(r.data) };
}

export const appInput = z.object({ clientId: z.string().trim().min(1).max(200), clientSecret: z.string().trim().min(1).max(500).optional() }).strict();
export const modeInput = z.object({ simulate: z.boolean() }).strict();

/** Only the host the social server built is ever followed, and only for the two platforms we support. */
const AUTH_HOSTS = new Set(['x.com', 'twitter.com', 'accounts.google.com']);
export function isTrustedAuthorizeUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && AUTH_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}
