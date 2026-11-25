import type { Platform } from '../domain/limits.ts';
import type { Endpoints } from '../platforms/endpoints.ts';

export interface Provider {
  platform: Platform;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  scopes: string[];
  extraAuthParams: Record<string, string>;
  /** TikTok joins scopes with commas and names the client id `client_key`. */
  scopeSeparator: ' ' | ',';
  clientIdParam: 'client_id' | 'client_key';
  /** TikTok's web flow does not document PKCE, so its sign-in relies on the single-use state alone. */
  pkce: boolean;
  clientId?: string;
  clientSecret?: string;
}

export interface StoredApp {
  clientId?: string;
  clientSecret?: string;
}
/**
 * TikTok's app keys from the environment. Until TikTok audits the app, the sandbox keys are used whenever they are set
 * (posts from a sandbox or unaudited app are visible only to the creator). POLTERGEIST_TIKTOK_ENV=production switches to
 * the main keys once the audit passes.
 */
export function tiktokEnvApp(env: NodeJS.ProcessEnv): { id?: string; secret?: string; sandbox: boolean } {
  const sandbox = env.POLTERGEIST_TIKTOK_ENV !== 'production' && Boolean(env.TIKTOK_SANDBOX_CLIENT_KEY);
  return sandbox
    ? { id: env.TIKTOK_SANDBOX_CLIENT_KEY, secret: env.TIKTOK_SANDBOX_CLIENT_SECRET, sandbox }
    : { id: env.TIKTOK_CLIENT_KEY, secret: env.TIKTOK_CLIENT_SECRET, sandbox };
}
export function envApp(platform: Platform, env: NodeJS.ProcessEnv): { id?: string; secret?: string } {
  if (platform === 'x') return { id: env.X_CLIENT_ID, secret: env.X_CLIENT_SECRET };
  if (platform === 'tiktok') return tiktokEnvApp(env);
  return { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET };
}
/** Client credentials come from the environment when it sets a client id, otherwise from what the person saved in the Studio. */
export function providerFor(platform: Platform, e: Endpoints, env: NodeJS.ProcessEnv, stored: StoredApp = {}): Provider {
  const { id: envId, secret: envSecret } = envApp(platform, env);
  const clientId = envId || stored.clientId || undefined;
  const clientSecret = envId ? envSecret || undefined : stored.clientSecret || undefined;
  if (platform === 'x') {
    return {
      platform,
      authorizeUrl: e.xAuthorize,
      tokenUrl: `${e.xApi}/2/oauth2/token`,
      revokeUrl: `${e.xApi}/2/oauth2/revoke`,
      scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'],
      extraAuthParams: {},
      scopeSeparator: ' ',
      clientIdParam: 'client_id',
      pkce: true,
      clientId,
      clientSecret,
    };
  }
  if (platform === 'tiktok') {
    return {
      platform,
      authorizeUrl: e.tiktokAuthorize,
      tokenUrl: `${e.tiktokApi}/v2/oauth/token/`,
      revokeUrl: `${e.tiktokApi}/v2/oauth/revoke/`,
      // user.info.basic names the account; video.publish posts directly; video.upload sends to the creator's inbox.
      scopes: ['user.info.basic', 'video.upload', 'video.publish'],
      extraAuthParams: {},
      scopeSeparator: ',',
      clientIdParam: 'client_key',
      pkce: false,
      clientId,
      clientSecret,
    };
  }
  return {
    platform,
    authorizeUrl: e.googleAuthorize,
    tokenUrl: e.googleToken,
    revokeUrl: e.googleRevoke,
    scopes: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/yt-analytics.readonly',
    ],
    extraAuthParams: { access_type: 'offline', prompt: 'consent' },
    scopeSeparator: ' ',
    clientIdParam: 'client_id',
    pkce: true,
    clientId,
    clientSecret,
  };
}

export const hasCredentials = (p: Provider): boolean => Boolean(p.clientId);
