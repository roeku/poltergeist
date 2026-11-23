import type { Env } from './env.ts';

export interface DemoState {
  on: boolean;
  /** Demo mode is a setting of the server host (POLTERGEIST_DEMO), the same for everyone on this Studio. */
  source: 'env' | 'default';
}

/** The Studio mirrors the server host's POLTERGEIST_DEMO. Each person still has a simulation switch per platform. */
export function demoState(env: Env): DemoState {
  if (env.POLTERGEIST_DEMO !== undefined && env.POLTERGEIST_DEMO !== '') return { on: env.POLTERGEIST_DEMO === '1', source: 'env' };
  return { on: false, source: 'default' };
}
