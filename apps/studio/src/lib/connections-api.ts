import * as z from 'zod/v4';
import type { Caller as HostedCaller } from './hosted/mcp.ts';

type Caller = Pick<HostedCaller, 'call'>;
export const platformInput = z.enum(['x', 'youtube', 'tiktok', 'instagram', 'facebook']);
export type Platform = z.infer<typeof platformInput>;

export interface AccountSetup {
  id: string;
  state: 'connected' | 'NEEDS_REAUTH';
  handle: string | null;
  /** Posts from this account go out for real right now. */
  live: boolean;
}
export const ACCOUNT_ID_RE = /^acct_[0-9a-f]{16}$/;
export interface PlatformSetup {
  platform: Platform;
  /** False for X while live X posting is off. */
  available: boolean;
  /** TikTok's sandbox app is in use: only its test accounts can connect, and their posts are private. */
  sandbox: boolean;
  /** env: environment variables; saved: the person's own app; bundled: the app that ships with Poltergeist. */
  app: { source: 'env' | 'saved' | 'bundled' | 'none'; clientIdHint: string | null; hasSecret: boolean };
  /** Every connected account on the platform (Req 29.1). */
  accounts: AccountSetup[];
  /** The first account, for screens that show one (the welcome). */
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
  const accounts: AccountSetup[] = (Array.isArray(d.accounts) ? d.accounts : []).filter(isObj).flatMap((a) =>
    typeof a.id === 'string' && ACCOUNT_ID_RE.test(a.id) && (a.state === 'connected' || a.state === 'NEEDS_REAUTH')
      ? [{ id: a.id, state: a.state, handle: typeof a.handle === 'string' ? a.handle : null, live: a.live === true }]
      : [],
  );
  const first = accounts[0];
  return {
    platform: d.platform === 'youtube' || d.platform === 'tiktok' || d.platform === 'instagram' || d.platform === 'facebook' ? d.platform : 'x',
    available: d.available === true,
    sandbox: d.sandbox === true,
    app: { source: app.source === 'env' || app.source === 'saved' || app.source === 'bundled' ? app.source : 'none', clientIdHint: typeof app.client_id_hint === 'string' ? app.client_id_hint : null, hasSecret: app.has_secret === true },
    accounts,
    account: { state: first?.state ?? null, handle: first?.handle ?? null },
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

/** Only the host the social server built is ever followed, and only for the platforms we support. */
const AUTH_HOSTS = new Set(['x.com', 'twitter.com', 'accounts.google.com', 'www.tiktok.com', 'www.facebook.com']);
export function isTrustedAuthorizeUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && AUTH_HOSTS.has(url.hostname);
  } catch {
    return false;
  }
}
