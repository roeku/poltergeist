import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { ToolError, type Db, type Vault } from '@poltergeist/shared';
import { limitsFromEnv, type LimitConfig, type Platform } from './domain/limits.ts';
import { hasCredentials } from './auth/providers.ts';
import { providerOf, simulating } from './auth/setup.ts';
import { accountFor, listAccounts } from './auth/accounts.ts';
import { DryRunPublisher } from './platforms/dryrun.ts';
import { XPublisher } from './platforms/x.ts';
import { YouTubePublisher } from './platforms/youtube.ts';
import { TikTokPublisher } from './platforms/tiktok.ts';
import { MetaPublisher } from './platforms/meta.ts';
import { DEFAULT_ENDPOINTS, type Endpoints } from './platforms/endpoints.ts';
import type { Publisher } from './platforms/types.ts';

export type Role = 'agent' | 'studio';

export interface AppContext {
  db: Db;
  role: Role;
  /** The user this context serves: the signed-in Studio user in HTTP mode, 'local' over stdio. */
  userId: string;
  limits: LimitConfig;
  /** Present only in the studio-role process. */
  approvalKey?: string;
  outputDir: string;
  demo: boolean;
  /** Demo mode or POLTERGEIST_DRY_RUN: nothing can go live, whatever the person chooses. */
  forcedSimulation: boolean;
  /** X costs the app owner money per post, so live X posting is off unless POLTERGEIST_X_LIVE=1. */
  xLive: boolean;
  now: () => number;
  env: NodeJS.ProcessEnv;
  fetch: typeof fetch;
  endpoints: Endpoints;
  oauthRedirectBase: string;
  vault?: Vault;
  /**
   * Chooses a publisher. With an account (the platform's account id, as drafts record it), live only if that account is
   * connected; without one, live if any account on the platform is. Dry-run otherwise.
   */
  selectPublisher(platform: Platform, externalId?: string): Publisher;
}

export function buildContext(
  db: Db,
  role: Role,
  env: NodeJS.ProcessEnv,
  overrides: Partial<Pick<AppContext, 'selectPublisher' | 'now' | 'fetch' | 'endpoints'>> = {},
): AppContext {
  const dataDir = env.POLTERGEIST_DATA_DIR ?? './data';
  const demo = env.POLTERGEIST_DEMO === '1';
  const forceDry = demo || env.POLTERGEIST_DRY_RUN === '1';
  const forcedSimulation = forceDry;
  const ctx: AppContext = {
    db,
    role,
    userId: env.POLTERGEIST_USER_ID ?? 'local',
    limits: limitsFromEnv(env),
    approvalKey: role === 'studio' ? env.POLTERGEIST_APPROVAL_KEY : undefined,
    outputDir: env.POLTERGEIST_OUTPUT_DIR ?? join(dataDir, 'clips'),
    demo,
    forcedSimulation,
    xLive: env.POLTERGEIST_X_LIVE === '1',
    now: overrides.now ?? (() => Date.now()),
    env,
    fetch: overrides.fetch ?? fetch,
    endpoints: overrides.endpoints ?? DEFAULT_ENDPOINTS,
    oauthRedirectBase: env.POLTERGEIST_OAUTH_REDIRECT_BASE ?? 'http://127.0.0.1:3000',
    selectPublisher: overrides.selectPublisher ?? ((p, ext) => selectPublisher(ctx, p, forceDry, ext)),
  };
  return ctx;
}

/**
 * Live publisher only when not forced to dry-run, client credentials exist, the account is connected,
 * and the person has not chosen to keep simulating this platform.
 */
function selectPublisher(ctx: AppContext, platform: Platform, forceDry: boolean, externalId?: string): Publisher {
  const provider = providerOf(ctx, platform);
  const connected = externalId !== undefined ? accountFor(ctx, platform, externalId)?.state === 'connected' : listAccounts(ctx, platform).some((a) => a.state === 'connected');
  if (forceDry || (platform === 'x' && !ctx.xLive) || !hasCredentials(provider) || !connected || simulating(ctx, platform)) return new DryRunPublisher(platform);
  if (platform === 'x') return new XPublisher(ctx);
  if (platform === 'instagram' || platform === 'facebook') return new MetaPublisher(ctx, platform);
  return platform === 'tiktok' ? new TikTokPublisher(ctx) : new YouTubePublisher(ctx);
}

/** Resolves a clip path and requires it to be inside the output directory (after symlink resolution). */
export function resolveClipPath(outputDir: string, clipPath: string): string {
  let root: string;
  let real: string;
  try {
    root = realpathSync(outputDir);
  } catch {
    throw new ToolError('FILE_NOT_FOUND', 'Output directory does not exist');
  }
  try {
    real = realpathSync(clipPath);
  } catch {
    throw new ToolError('FILE_NOT_FOUND', 'Clip file not found');
  }
  if (real !== root && !real.startsWith(root.endsWith('/') ? root : root + '/')) {
    throw new ToolError('INVALID_INPUT', 'Clip must be inside the output directory', { fields: [{ field: 'clip_path', reason: 'outside output directory' }] });
  }
  return real;
}
