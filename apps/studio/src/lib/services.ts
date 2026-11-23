import { RateLimiter } from './security/rate-limit.ts';
import { LlmService, type LlmPublicView } from './agent/llm.ts';
import { PROVIDER_INFO, PROVIDERS } from './agent/providers.ts';
import { authConfigured } from './auth.ts';
import { UserSettings } from './store/user-settings.ts';
import type { Viewer } from './viewer.ts';
import { McpRouter } from './router/router.ts';
import { loadServerSpecs } from './router/spec.ts';
import { repoRoot } from './paths.ts';
import { studioDb } from './store/db.ts';
import { SettingsStore } from './store/settings.ts';
import type { ChatDeps } from './chat/handle.ts';
import { isNamed } from './errors.ts';
import { applyDemo, demoState } from './demo.ts';

export interface Services {
  router: McpRouter;
  /** Resolves when each server has finished its first connection attempt. */
  ready: Promise<void>;
  settings: SettingsStore;
  chatLimiter: RateLimiter;
  busy: Map<string, number>;
  demo: boolean;
}

type G = typeof globalThis & { __poltergeistServices?: Services };

/**
 * Everything long-lived, created once per process. It sits on globalThis so dev hot reload does not spawn a second set of MCP servers.
 * `instrumentation.ts` calls this at startup, and every route calls it too in case instrumentation did not run.
 */
export function services(): Services {
  const g = globalThis as G;
  if (g.__poltergeistServices) return g.__poltergeistServices;
  const env = process.env;
  const settings = new SettingsStore(studioDb(), env);
  const demo = demoState(settings, env).on;
  const router = new McpRouter(applyDemo(loadServerSpecs(repoRoot(), env), demo));
  const ready = router.start().catch(() => undefined); // servers keep retrying in the background; failures show up in status
  const s: Services = {
    router,
    ready,
    settings,
    chatLimiter: new RateLimiter(30, 60_000),
    busy: new Map(),
    demo,
  };
  g.__poltergeistServices = s;
  const stop = () => void router.close();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return s;
}

/**
 * The environment the model settings may read. With sign-in on, many people share this Studio, so provider keys in the
 * server environment are ignored: everyone brings their own key (Req 20.6). Local development keeps the override (Req 2A.5).
 */
export function llmEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!authConfigured()) return env;
  const out = { ...env };
  for (const id of PROVIDERS) delete out[PROVIDER_INFO[id].envKey];
  return out;
}

/** One viewer's model settings, stored encrypted in Postgres. The local user brings its pre-Revision 2 settings along once. */
export function llmFor(viewer: Pick<Viewer, 'id' | 'mode'>): LlmService {
  const legacy = viewer.mode === 'local' ? services().settings : undefined;
  return new LlmService(new UserSettings(viewer.id, process.env, legacy), llmEnv());
}

export function chatDeps(viewer: Pick<Viewer, 'id' | 'mode'>): ChatDeps {
  const s = services();
  return { router: s.router, db: studioDb(), llm: llmFor(viewer), limiter: s.chatLimiter, demo: s.demo, busy: s.busy, ready: s.ready };
}

/** The language-model settings as the browser may see them, or null when the secret key is missing and nothing can be read. */
export async function llmViewOrNull(viewer: Pick<Viewer, 'id' | 'mode'>): Promise<LlmPublicView | null> {
  try {
    return await llmFor(viewer).view();
  } catch (e) {
    if (isNamed(e, 'SecretKeyMissing')) return null;
    throw e;
  }
}
