import type { Env } from './env.ts';
import type { McpRouter } from './router/router.ts';
import type { ServerSpec } from './router/spec.ts';
import type { SettingsStore } from './store/settings.ts';

const KEY = 'demo_mode';
/** The servers whose behaviour demo mode changes. Media does not care. */
export const DEMO_SERVERS = ['social', 'social-studio', 'analytics'] as const;

export interface DemoState {
  on: boolean;
  /** Where the value comes from: the switch in the Studio, POLTERGEIST_DEMO, or nothing (off). */
  source: 'saved' | 'env' | 'default';
}

/** The Studio's switch wins; POLTERGEIST_DEMO is only the starting value. */
export function demoState(settings: Pick<SettingsStore, 'get'>, env: Env): DemoState {
  let saved: boolean | undefined;
  try {
    saved = settings.get<boolean>(KEY);
  } catch {
    saved = undefined; // no secret key yet: nothing can be saved, so the environment decides
  }
  if (typeof saved === 'boolean') return { on: saved, source: 'saved' };
  if (env.POLTERGEIST_DEMO !== undefined && env.POLTERGEIST_DEMO !== '') return { on: env.POLTERGEIST_DEMO === '1', source: 'env' };
  return { on: false, source: 'default' };
}

/** Puts the value into the server specs before they start. It overrides what mcp.json says, which configures Kiro's own copy of the servers. */
export function applyDemo(specs: ServerSpec[], on: boolean): ServerSpec[] {
  for (const s of specs) if ((DEMO_SERVERS as readonly string[]).includes(s.id)) s.env.POLTERGEIST_DEMO = on ? '1' : '0';
  return specs;
}

/** Saves the switch and restarts the affected servers with it. */
export async function setDemo(settings: Pick<SettingsStore, 'set'>, router: Pick<McpRouter, 'restart' | 'status'>, on: boolean): Promise<void> {
  settings.set(KEY, on);
  const ids = new Set(router.status().map((s) => s.id));
  await Promise.all(DEMO_SERVERS.filter((id) => ids.has(id)).map((id) => router.restart(id, { POLTERGEIST_DEMO: on ? '1' : '0' })));
}
