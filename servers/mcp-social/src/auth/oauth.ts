import { createHash, randomBytes } from 'node:crypto';
import { ToolError } from '@poltergeist/shared';
import type { AppContext } from '../context.ts';
import type { Platform } from '../domain/limits.ts';
import { hasCredentials, metaPlatform } from './providers.ts';
import { connectMeta } from '../platforms/meta.ts';
import { providerOf } from './setup.ts';
import { requireAccount, upsertAccount } from './accounts.ts';
import { TokenEndpointError, getAccessToken, getVault, readAccessToken, readRefreshToken, storeTokens, tokenRequest, type TokenResponse } from './tokens.ts';
const APP_NAME: Record<Platform, string> = { x: 'X', youtube: 'Google', tiktok: 'TikTok', instagram: 'Meta', facebook: 'Meta' };

const PENDING_TTL_MS = 5 * 60 * 1000;
const b64u = (b: Buffer) => b.toString('base64url');
const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * Google: the Studio's origin with no path, which is the loopback form Google documents for Desktop app clients
 * (any port works, nothing to register). The Studio's home page hands the response on to its callback route.
 * X and TikTok: the fixed callback path, which must be registered exactly in the platform's app.
 */
export function redirectUri(ctx: AppContext, platform: Platform): string {
  const base = ctx.oauthRedirectBase.replace(/\/+$/, '');
  // Instagram and Facebook are one Facebook Login flow with one redirect address.
  return platform === 'youtube' ? base : `${base}/auth/callback/${metaPlatform(platform) ? 'facebook' : platform}`;
}

function purgeExpired(ctx: AppContext): void {
  ctx.db.prepare('DELETE FROM oauth_pending WHERE expires_at < ?').run(ctx.now() - PENDING_TTL_MS);
}

export function authBegin(ctx: AppContext, requested: Platform): { authorizeUrl: string; expiresAt: number } {
  const platform: Platform = metaPlatform(requested) ? 'facebook' : requested;
  if (platform === 'x' && !ctx.xLive) {
    throw new ToolError('AUTH_REQUIRED', 'Posting to X is turned off in this version of Poltergeist. X drafts are simulated.', { platform, reason: 'x_disabled' });
  }
  const provider = providerOf(ctx, platform);
  if (!hasCredentials(provider)) {
    throw new ToolError('AUTH_REQUIRED', `No ${APP_NAME[platform]} app is set up yet, so ${platform} stays in simulation mode. Add the app from the connections card (type /connections in a séance)`, { platform, reason: 'no_client_credentials' });
  }
  const vault = getVault(ctx);
  purgeExpired(ctx);
  const state = b64u(randomBytes(32));
  const verifier = b64u(randomBytes(32));
  const challenge = b64u(createHash('sha256').update(verifier).digest());
  const now = ctx.now();
  ctx.db.prepare('INSERT INTO oauth_pending (state, platform, verifier_enc, created_at, expires_at) VALUES (?,?,?,?,?)')
    .run(sha256Hex(state), platform, vault.encrypt(verifier, 'oauth-pending', `pending:${platform}`), now, now + PENDING_TTL_MS);
  const url = new URL(provider.authorizeUrl);
  const q = {
    response_type: 'code',
    [provider.clientIdParam]: provider.clientId!,
    redirect_uri: redirectUri(ctx, platform),
    ...(provider.scopes.length ? { scope: provider.scopes.join(provider.scopeSeparator) } : {}),
    state,
    ...(provider.pkce ? { code_challenge: challenge, code_challenge_method: 'S256' } : {}),
    ...provider.extraAuthParams,
  };
  for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
  return { authorizeUrl: url.toString(), expiresAt: now + PENDING_TTL_MS };
}

async function fetchIdentity(ctx: AppContext, platform: Platform, accessToken: string, signal?: AbortSignal): Promise<{ accountId: string; handle: string }> {
  const headers = { authorization: `Bearer ${accessToken}`, accept: 'application/json' };
  if (platform === 'x') {
    const res = await ctx.fetch(`${ctx.endpoints.xApi}/2/users/me`, { headers, signal });
    if (!res.ok) throw new ToolError('PLATFORM_ERROR', `Could not read the X account (${res.status})`);
    const j = (await res.json()) as { data?: { id: string; username: string } };
    if (!j.data) throw new ToolError('PLATFORM_ERROR', 'X returned no account');
    return { accountId: j.data.id, handle: `@${j.data.username}` };
  }
  if (platform === 'tiktok') {
    const res = await ctx.fetch(`${ctx.endpoints.tiktokApi}/v2/user/info/?fields=open_id,display_name`, { headers, signal });
    const j = (await res.json().catch(() => ({}))) as { data?: { user?: { open_id?: string; display_name?: string } } };
    const u = j.data?.user;
    if (!res.ok || !u?.open_id) throw new ToolError('PLATFORM_ERROR', `Could not read the TikTok account (${res.status})`);
    return { accountId: u.open_id, handle: u.display_name || 'TikTok account' };
  }
  const res = await ctx.fetch(`${ctx.endpoints.googleApi}/youtube/v3/channels?part=snippet&mine=true`, { headers, signal });
  if (!res.ok) throw new ToolError('PLATFORM_ERROR', `Could not read the YouTube channel (${res.status})`);
  const j = (await res.json()) as { items?: { id: string; snippet?: { title?: string } }[] };
  const c = j.items?.[0];
  if (!c) throw new ToolError('PLATFORM_ERROR', 'This Google account has no YouTube channel');
  return { accountId: c.id, handle: c.snippet?.title ?? c.id };
}

/** Validates state (single use), exchanges the code with the stored verifier, stores encrypted tokens. */
export interface ConnectedAccount {
  platform: Platform;
  handle: string;
  accountId: string;
}
export async function authComplete(ctx: AppContext, input: { state: string; code: string }, signal?: AbortSignal): Promise<{ platform: Platform; handle: string; accountId: string; accounts: ConnectedAccount[] }> {
  const vault = getVault(ctx);
  const key = sha256Hex(input.state);
  const row = ctx.db.transaction(() => {
    const r = ctx.db.prepare('SELECT platform, verifier_enc, expires_at FROM oauth_pending WHERE state=?').get(key) as
      | { platform: Platform; verifier_enc: Buffer; expires_at: number }
      | undefined;
    if (r) ctx.db.prepare('DELETE FROM oauth_pending WHERE state=?').run(key); // single use, even on failure
    return r;
  }).immediate();
  if (!row) throw new ToolError('AUTH_REQUIRED', 'Unknown or already used sign-in request. Start the connection again.', { reason: 'unknown_state' });
  if (row.expires_at < ctx.now()) throw new ToolError('AUTH_TIMEOUT', 'The sign-in took longer than 5 minutes. Start again.');
  const platform = row.platform;
  const provider = providerOf(ctx, platform);
  const verifier = vault.decrypt(row.verifier_enc, 'oauth-pending', `pending:${platform}`);
  if (platform === 'facebook') {
    const accounts = await connectMeta(ctx, provider, input.code, redirectUri(ctx, platform), signal);
    return { ...accounts[0]!, accounts };
  }
  let t: TokenResponse;
  try {
    t = await tokenRequest(ctx, provider, {
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: redirectUri(ctx, platform),
      ...(provider.pkce ? { code_verifier: verifier } : {}),
    }, signal);
  } catch (e) {
    if (e instanceof TokenEndpointError) throw new ToolError('AUTH_REQUIRED', `The platform rejected the sign-in (${e.status}). Start again.`, { platform, status: e.status });
    throw e;
  }
  const who = await fetchIdentity(ctx, platform, t.access_token, signal);
  // Another account on the same platform is added beside the others; the same one signing in again is reconnected.
  const acct = upsertAccount(ctx, platform, who.accountId, who.handle);
  storeTokens(ctx, acct.id, t);
  const one = { platform, handle: who.handle, accountId: acct.id };
  return { ...one, accounts: [one] };
}

/** Forces a refresh so another process (analytics) can use a fresh access token. */
export async function connectionRefresh(ctx: AppContext, accountId: string, signal?: AbortSignal): Promise<void> {
  requireAccount(ctx, accountId);
  await getAccessToken(ctx, accountId, signal, true);
}

/** Disconnects one account: revokes its tokens where the platform supports it, then deletes them here. */
export async function disconnect(ctx: AppContext, accountId: string, signal?: AbortSignal): Promise<{ revoked: boolean; platform: Platform }> {
  const { platform } = requireAccount(ctx, accountId);
  const provider = providerOf(ctx, platform);
  let revoked = false;
  const refresh = readRefreshToken(ctx, accountId);
  if (metaPlatform(platform)) {
    // Meta's page tokens cannot be revoked one by one. Removing the app is done in Facebook's settings (docs/platform-setup/meta.md).
    ctx.db.prepare('DELETE FROM accounts WHERE id=?').run(accountId);
    return { revoked: false, platform };
  }
  const access = platform === 'tiktok' ? readAccessToken(ctx, accountId) : undefined;
  if (platform === 'tiktok' && access && provider.clientId && provider.clientSecret) {
    // TikTok revokes the access token, which ends the whole grant.
    try {
      const res = await ctx.fetch(provider.revokeUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_key: provider.clientId, client_secret: provider.clientSecret, token: access }),
        signal,
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string | { code?: string } };
      revoked = res.ok && (j.error === undefined || j.error === '' || (typeof j.error === 'object' && (j.error.code ?? 'ok') === 'ok'));
    } catch {
      revoked = false;
    }
  } else if (refresh && provider.clientId && platform !== 'tiktok') {
    try {
      const res =
        platform === 'x'
          ? await ctx.fetch(provider.revokeUrl, {
              method: 'POST',
              headers: { 'content-type': 'application/x-www-form-urlencoded', ...(provider.clientSecret ? { authorization: `Basic ${Buffer.from(`${provider.clientId}:${provider.clientSecret}`).toString('base64')}` } : {}) },
              body: new URLSearchParams({ token: refresh, token_type_hint: 'refresh_token', client_id: provider.clientId }),
              signal,
            })
          : await ctx.fetch(`${provider.revokeUrl}?token=${encodeURIComponent(refresh)}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, signal });
      revoked = res.ok;
    } catch {
      revoked = false; // best effort; tokens are deleted locally regardless
    }
  }
  ctx.db.prepare('DELETE FROM accounts WHERE id=?').run(accountId);
  return { revoked, platform };
}

