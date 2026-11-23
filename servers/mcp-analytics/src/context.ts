import { join } from 'node:path';
import { KeyError, ToolError, createVault, type Db, type Vault } from '@poltergeist/shared';
import { DEFAULT_ENDPOINTS, type Endpoints } from './platforms/endpoints.ts';

export interface AppContext {
  db: Db;
  env: NodeJS.ProcessEnv;
  socialDbPath: string;
  demo: boolean;
  /** Simulated hours per real hour for synthetic data. */
  synthScale: number;
  now: () => number;
  fetch: typeof fetch;
  endpoints: Endpoints;
  vault?: Vault;
}

export function buildContext(db: Db, env: NodeJS.ProcessEnv, overrides: Partial<Pick<AppContext, 'now' | 'fetch' | 'endpoints' | 'socialDbPath'>> = {}): AppContext {
  const dataDir = env.POLTERGEIST_DATA_DIR ?? './data';
  const scale = Number(env.POLTERGEIST_SYNTH_TIME_SCALE);
  return {
    db,
    env,
    socialDbPath: overrides.socialDbPath ?? join(dataDir, 'social.db'),
    demo: env.POLTERGEIST_DEMO === '1',
    synthScale: Number.isFinite(scale) && scale > 0 ? scale : 60,
    now: overrides.now ?? (() => Date.now()),
    fetch: overrides.fetch ?? fetch,
    endpoints: overrides.endpoints ?? DEFAULT_ENDPOINTS,
  };
}

export function getVault(ctx: AppContext): Vault {
  try {
    return (ctx.vault ??= createVault(ctx.env));
  } catch (e) {
    if (e instanceof KeyError) throw new ToolError('AUTH_REQUIRED', 'POLTERGEIST_SECRET_KEY is not configured for mcp-analytics', { reason: 'missing_secret_key' });
    throw e;
  }
}
