import { KeyError, TOKEN_PURPOSE, ToolError, createVault, tokenAad, type Vault } from '@poltergeist/shared';
import type { AppContext } from '../context.ts';
import type { Platform } from '../domain/limits.ts';
import type { Provider } from './providers.ts';
import { providerOf } from './setup.ts';

const REFRESH_WINDOW_MS = 5 * 60 * 1000;
const PURPOSE = TOKEN_PURPOSE;

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
}

export function getVault(ctx: AppContext): Vault {
  try {
    return (ctx.vault ??= createVault(ctx.env));
  } catch (e) {
    if (e instanceof KeyError) throw new ToolError('AUTH_REQUIRED', 'POLTERGEIST_SECRET_KEY is not configured', { reason: 'missing_secret_key' });
    throw e;
  }
}

export const aad = (platform: Platform, accountId: string) => tokenAad(platform, accountId);

/** Form-encoded token endpoint call. Confidential X clients authenticate with Basic auth. */
export async function tokenRequest(ctx: AppContext, p: Provider, params: Record<string, string>, signal?: AbortSignal): Promise<TokenResponse> {
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  if (p.platform === 'x' && p.clientSecret) {
    headers.authorization = `Basic ${Buffer.from(`${p.clientId}:${p.clientSecret}`).toString('base64')}`;
  } else {
    body.set('client_id', p.clientId ?? '');
    if (p.clientSecret) body.set('client_secret', p.clientSecret);
  }
  const res = await ctx.fetch(p.tokenUrl, { method: 'POST', headers, body, signal });
  if (!res.ok) throw new TokenEndpointError(res.status);
  return (await res.json()) as TokenResponse;
}

export class TokenEndpointError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`token endpoint returned ${status}`);
    this.name = 'TokenEndpointError';
    this.status = status;
  }
}

interface Row {
  account_id: string;
  state: 'connected' | 'NEEDS_REAUTH';
  access_token_enc: Buffer | null;
  refresh_token_enc: Buffer | null;
  expires_at: number | null;
}

const readRow = (ctx: AppContext, platform: Platform) =>
  ctx.db.prepare('SELECT account_id, state, access_token_enc, refresh_token_enc, expires_at FROM connections WHERE platform=?').get(platform) as Row | undefined;

export function markNeedsReauth(ctx: AppContext, platform: Platform): void {
  ctx.db.prepare("UPDATE connections SET state='NEEDS_REAUTH', updated_at=? WHERE platform=?").run(ctx.now(), platform);
}

const inflight = new Map<string, Promise<string>>();

/** Returns a valid access token, refreshing it first when it expires within 5 minutes. Never returned through any tool. */
export async function getAccessToken(ctx: AppContext, platform: Platform, signal?: AbortSignal, force = false): Promise<string> {
  const key = `${ctx.db.name}:${platform}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = doGetAccessToken(ctx, platform, signal, force).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function doGetAccessToken(ctx: AppContext, platform: Platform, signal: AbortSignal | undefined, force: boolean): Promise<string> {
  const row = readRow(ctx, platform);
  if (!row || row.state !== 'connected' || !row.access_token_enc) throw new ToolError('AUTH_REQUIRED', `${platform} is not connected`, { platform });
  const vault = getVault(ctx);
  let access: string;
  try {
    access = vault.decrypt(row.access_token_enc, PURPOSE, aad(platform, row.account_id));
  } catch {
    markNeedsReauth(ctx, platform);
    throw new ToolError('AUTH_REQUIRED', `Stored ${platform} credentials cannot be read. Reconnect the account.`, { platform });
  }
  const expiring = row.expires_at !== null && row.expires_at - ctx.now() < REFRESH_WINDOW_MS;
  if (!expiring && !force) return access;

  const provider = providerOf(ctx, platform);
  if (!row.refresh_token_enc || !provider.clientId) {
    if (!expiring) return access;
    markNeedsReauth(ctx, platform);
    throw new ToolError('AUTH_REQUIRED', `${platform} session expired. Reconnect the account.`, { platform });
  }
  try {
    const refresh = vault.decrypt(row.refresh_token_enc, PURPOSE, aad(platform, row.account_id));
    const t = await tokenRequest(ctx, provider, { grant_type: 'refresh_token', refresh_token: refresh }, signal);
    storeTokens(ctx, platform, row.account_id, t, refresh);
    return t.access_token;
  } catch (e) {
    // Another process may have refreshed already (refresh tokens can rotate).
    const again = readRow(ctx, platform);
    if (again?.access_token_enc && again.expires_at && again.expires_at - ctx.now() >= REFRESH_WINDOW_MS && again.state === 'connected') {
      return vault.decrypt(again.access_token_enc, PURPOSE, aad(platform, again.account_id));
    }
    if (signal?.aborted) throw e;
    markNeedsReauth(ctx, platform);
    throw new ToolError('AUTH_REQUIRED', `Refreshing ${platform} credentials failed. Reconnect the account.`, { platform });
  }
}

export function storeTokens(ctx: AppContext, platform: Platform, accountId: string, t: TokenResponse, previousRefresh?: string): void {
  const vault = getVault(ctx);
  const a = aad(platform, accountId);
  const refresh = t.refresh_token ?? previousRefresh;
  ctx.db
    .prepare("UPDATE connections SET access_token_enc=?, refresh_token_enc=?, expires_at=?, scopes=COALESCE(?, scopes), state='connected', updated_at=? WHERE platform=?")
    .run(
      vault.encrypt(t.access_token, PURPOSE, a),
      refresh ? vault.encrypt(refresh, PURPOSE, a) : null,
      t.expires_in ? ctx.now() + t.expires_in * 1000 : null,
      t.scope ?? null,
      ctx.now(),
      platform,
    );
}

export function readRefreshToken(ctx: AppContext, platform: Platform): string | undefined {
  const row = readRow(ctx, platform);
  if (!row?.refresh_token_enc) return undefined;
  try {
    return getVault(ctx).decrypt(row.refresh_token_enc, PURPOSE, aad(platform, row.account_id));
  } catch {
    return undefined;
  }
}
export { PURPOSE as TOKEN_PURPOSE };
