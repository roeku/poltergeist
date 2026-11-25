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
  /** TikTok: the account the token belongs to. */
  open_id?: string;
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

/**
 * Form-encoded token endpoint call. Confidential X clients authenticate with Basic auth; TikTok names the client id
 * `client_key` and can answer an error with HTTP 200, so a response without an access token counts as rejected.
 */
export async function tokenRequest(ctx: AppContext, p: Provider, params: Record<string, string>, signal?: AbortSignal): Promise<TokenResponse> {
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
  if (p.platform === 'x' && p.clientSecret) {
    headers.authorization = `Basic ${Buffer.from(`${p.clientId}:${p.clientSecret}`).toString('base64')}`;
  } else {
    body.set(p.clientIdParam, p.clientId ?? '');
    if (p.clientSecret) body.set('client_secret', p.clientSecret);
  }
  const res = await ctx.fetch(p.tokenUrl, { method: 'POST', headers, body, signal });
  if (!res.ok) throw new TokenEndpointError(res.status);
  const t = (await res.json().catch(() => ({}))) as Partial<TokenResponse>;
  if (typeof t.access_token !== 'string' || !t.access_token) throw new TokenEndpointError(400);
  return t as TokenResponse;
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
  id: string;
  platform: Platform;
  external_id: string;
  state: 'connected' | 'NEEDS_REAUTH';
  access_token_enc: Buffer | null;
  refresh_token_enc: Buffer | null;
  expires_at: number | null;
}
const readRow = (ctx: AppContext, accountId: string) =>
  ctx.db.prepare('SELECT id, platform, external_id, state, access_token_enc, refresh_token_enc, expires_at FROM accounts WHERE id=?').get(accountId) as Row | undefined;
export function markNeedsReauth(ctx: AppContext, accountId: string): void {
  ctx.db.prepare("UPDATE accounts SET state='NEEDS_REAUTH', updated_at=? WHERE id=?").run(ctx.now(), accountId);
}
const inflight = new Map<string, Promise<string>>();
/** Returns a valid access token for one account, refreshing it first when it expires within 5 minutes. Never returned through any tool. */
export async function getAccessToken(ctx: AppContext, accountId: string, signal?: AbortSignal, force = false): Promise<string> {
  const key = `${ctx.db.name}:${accountId}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = doGetAccessToken(ctx, accountId, signal, force).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
async function doGetAccessToken(ctx: AppContext, accountId: string, signal: AbortSignal | undefined, force: boolean): Promise<string> {
  const row = readRow(ctx, accountId);
  if (!row || row.state !== 'connected' || !row.access_token_enc) throw new ToolError('AUTH_REQUIRED', 'That account is not connected', { account_id: accountId });
  const platform = row.platform;
  const vault = getVault(ctx);
  let access: string;
  try {
    access = vault.decrypt(row.access_token_enc, PURPOSE, aad(platform, row.external_id));
  } catch {
    markNeedsReauth(ctx, accountId);
    throw new ToolError('AUTH_REQUIRED', `Stored ${platform} credentials cannot be read. Reconnect the account.`, { platform, account_id: accountId });
  }
  const expiring = row.expires_at !== null && row.expires_at - ctx.now() < REFRESH_WINDOW_MS;
  if (!expiring && !force) return access;
  const provider = providerOf(ctx, platform);
  if (!row.refresh_token_enc || !provider.clientId) {
    if (!expiring) return access;
    markNeedsReauth(ctx, accountId);
    throw new ToolError('AUTH_REQUIRED', `${platform} session expired. Reconnect the account.`, { platform, account_id: accountId });
  }
  try {
    const refresh = vault.decrypt(row.refresh_token_enc, PURPOSE, aad(platform, row.external_id));
    const t = await tokenRequest(ctx, provider, { grant_type: 'refresh_token', refresh_token: refresh }, signal);
    storeTokens(ctx, accountId, t, refresh);
    return t.access_token;
  } catch (e) {
    // Another process may have refreshed already (refresh tokens can rotate).
    const again = readRow(ctx, accountId);
    if (again?.access_token_enc && again.expires_at && again.expires_at - ctx.now() >= REFRESH_WINDOW_MS && again.state === 'connected') {
      return vault.decrypt(again.access_token_enc, PURPOSE, aad(platform, again.external_id));
    }
    if (signal?.aborted) throw e;
    markNeedsReauth(ctx, accountId);
    throw new ToolError('AUTH_REQUIRED', `Refreshing ${platform} credentials failed. Reconnect the account.`, { platform, account_id: accountId });
  }
}
export function storeTokens(ctx: AppContext, accountId: string, t: TokenResponse, previousRefresh?: string): void {
  const row = readRow(ctx, accountId);
  if (!row) throw new ToolError('NOT_FOUND', 'Unknown account', { account_id: accountId });
  const vault = getVault(ctx);
  const a = aad(row.platform, row.external_id);
  const refresh = t.refresh_token ?? previousRefresh;
  ctx.db
    .prepare("UPDATE accounts SET access_token_enc=?, refresh_token_enc=?, expires_at=?, scopes=COALESCE(?, scopes), state='connected', updated_at=? WHERE id=?")
    .run(
      vault.encrypt(t.access_token, PURPOSE, a),
      refresh ? vault.encrypt(refresh, PURPOSE, a) : null,
      t.expires_in ? ctx.now() + t.expires_in * 1000 : null,
      t.scope ?? null,
      ctx.now(),
      accountId,
    );
}
/** The stored access token as is, without refreshing it (revoking on disconnect). */
export function readAccessToken(ctx: AppContext, accountId: string): string | undefined {
  const row = readRow(ctx, accountId);
  if (!row?.access_token_enc) return undefined;
  try {
    return getVault(ctx).decrypt(row.access_token_enc, PURPOSE, aad(row.platform, row.external_id));
  } catch {
    return undefined;
  }
}
export function readRefreshToken(ctx: AppContext, accountId: string): string | undefined {
  const row = readRow(ctx, accountId);
  if (!row?.refresh_token_enc) return undefined;
  try {
    return getVault(ctx).decrypt(row.refresh_token_enc, PURPOSE, aad(row.platform, row.external_id));
  } catch {
    return undefined;
  }
}
export { PURPOSE as TOKEN_PURPOSE };
