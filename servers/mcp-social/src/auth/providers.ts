import type { Platform } from '../domain/limits.ts';
import type { Endpoints } from '../platforms/endpoints.ts';

export interface Provider {
  platform: Platform;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  scopes: string[];
  extraAuthParams: Record<string, string>;
  clientId?: string;
  clientSecret?: string;
}

export interface StoredApp {
  clientId?: string;
  clientSecret?: string;
}
/** Client credentials come from the environment when it sets a client id, otherwise from what the person saved in the Studio. */
export function providerFor(platform: Platform, e: Endpoints, env: NodeJS.ProcessEnv, stored: StoredApp = {}): Provider {
  const envId = platform === 'x' ? env.X_CLIENT_ID : env.GOOGLE_CLIENT_ID;
  const envSecret = platform === 'x' ? env.X_CLIENT_SECRET : env.GOOGLE_CLIENT_SECRET;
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
    clientId,
    clientSecret,
  };
}

export const hasCredentials = (p: Provider): boolean => Boolean(p.clientId);
