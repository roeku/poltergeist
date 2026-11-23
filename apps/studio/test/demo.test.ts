import { describe, expect, it } from 'vitest';
import { applyDemo, demoState, setDemo } from '../src/lib/demo.ts';
import type { ServerSpec } from '../src/lib/router/spec.ts';
import { memStore } from './helpers.ts';

const spec = (id: string, env: Record<string, string> = {}) => ({ id, env }) as unknown as ServerSpec;

describe('demo mode switch', () => {
  it('starts from POLTERGEIST_DEMO, and the saved switch wins after that', () => {
    const { store } = memStore();
    expect(demoState(store, { POLTERGEIST_DEMO: '1' })).toEqual({ on: true, source: 'env' });
    expect(demoState(store, {})).toEqual({ on: false, source: 'default' });
    store.set('demo_mode', false);
    expect(demoState(store, { POLTERGEIST_DEMO: '1' })).toEqual({ on: false, source: 'saved' });
  });
  it('without a secret key nothing is saved, so the environment decides', () => {
    const { store } = memStore({});
    expect(demoState(store, { POLTERGEIST_DEMO: '1' })).toEqual({ on: true, source: 'env' });
  });
  it('overrides mcp.json for social and analytics only', () => {
    const specs = applyDemo([spec('media'), spec('social', { POLTERGEIST_DEMO: '1' }), spec('social-studio'), spec('analytics')], false);
    expect(specs.map((s) => s.env.POLTERGEIST_DEMO)).toEqual([undefined, '0', '0', '0']);
  });
  it('restarts each affected server that exists, with the new value', async () => {
    const { store } = memStore();
    const restarted: [string, Record<string, string>][] = [];
    const router = { status: () => [{ id: 'media' }, { id: 'social' }, { id: 'analytics' }] as never, restart: async (id: string, env: Record<string, string>) => void restarted.push([id, env]) };
    await setDemo(store, router, true);
    expect(restarted).toEqual([['social', { POLTERGEIST_DEMO: '1' }], ['analytics', { POLTERGEIST_DEMO: '1' }]]);
    expect(demoState(store, {}).on).toBe(true);
  });
});
