import { RateLimiter } from './security/rate-limit.ts';
import { LlmService, type LlmPublicView } from './agent/llm.ts';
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
  llm: LlmService;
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
    llm: new LlmService(settings, env),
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

export function chatDeps(): ChatDeps {
  const s = services();
  return { router: s.router, db: studioDb(), llm: s.llm, limiter: s.chatLimiter, demo: s.demo, busy: s.busy, ready: s.ready };
}


/** The language-model settings as the browser may see them, or null when the secret key is missing and nothing can be read. */
export function llmViewOrNull(): LlmPublicView | null {
  try {
    return services().llm.view();
  } catch (e) {
    if (isNamed(e, 'SecretKeyMissing')) return null;
    throw e;
  }
}
