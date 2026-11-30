/** show_connections: the platforms and accounts as the agent reads them (never an app id, secret or redirect address), and who may act. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { expectNoSecrets, internalRequest, seedWorkspaces, USERS, WS_A, WS_B } from './show-helpers.ts';
const asked: { scope: string; server: string; tool: string }[] = [];
const platform = (name: string, handle: string | null) => ({
  platform: name, available: name !== 'x', sandbox: name === 'tiktok', live: false, simulate: true, forced_simulation: false,
  redirect_uri: 'https://studio.example/auth/callback/' + name,
  app: { source: 'saved', client_id_hint: 'CLIENTHINT-1234', has_secret: true },
  accounts: handle ? [{ id: `acct_${'a'.repeat(16)}`, state: 'connected', handle, live: false, access_token: 'leak-me', refresh_token: 'leak-me-too' }] : [],
});
vi.mock('../src/lib/hosted/mcp.ts', () => ({
  callerFor: (scope: string) => ({
    call: async (server: string, tool: string) => {
      asked.push({ scope, server, tool });
      return { ok: true as const, data: { demo: false, platforms: [platform('youtube', `${scope} channel`), platform('tiktok', null), platform('instagram', null), platform('facebook', null), platform('x', null)] } };
    },
  }),
}));
const route = await import('../src/app/api/internal/show/route.ts');
const { cardsFor } = await import('../src/lib/agent/cards.ts');
beforeAll(seedWorkspaces);
const get = (who: Parameters<typeof internalRequest>[1], q = '') => route.GET(internalRequest(`/api/internal/show?kind=connections${q}`, who));
describe('/api/internal/show?kind=connections', () => {
  it('lists each platform and its accounts for the turn’s workspace, and nothing secret', async () => {
    const body = (await (await get({ user: USERS.owner, workspace: WS_A })).json()) as { type: string; platforms: { platform: string; accounts: { handle: string }[]; app_configured: boolean }[] };
    expect(body.type).toBe('connections');
    expect(body.platforms.map((p) => p.platform)).toEqual(['youtube', 'tiktok', 'instagram', 'facebook', 'x']);
    expect(body.platforms[0]!.accounts.map((a) => a.handle)).toEqual(['wsA channel']);
    expect(body.platforms[0]!.app_configured).toBe(true);
    expectNoSecrets(body);
    expect(JSON.stringify(body)).not.toMatch(/CLIENTHINT|leak-me|studio\.example/);
  });
  it('asks the studio-role server as the turn’s workspace only, and refuses a stranger', async () => {
    asked.length = 0;
    await get({ user: USERS.owner, workspace: WS_A });
    await get({ user: USERS.outsider, workspace: WS_B });
    expect(asked).toEqual([{ scope: 'wsA', server: 'social-studio', tool: 'setup_status' }, { scope: 'wsB', server: 'social-studio', tool: 'setup_status' }]);
    expect((await get({ user: USERS.outsider, workspace: WS_A })).status).toBe(403);
    expect(asked).toHaveLength(2);
  });
  it('says only owners can act: viewers, editors and publishers get a card without actions', async () => {
    const can = async (user: string) => ((await (await get({ user, workspace: WS_A })).json()) as { can_act: boolean }).can_act;
    expect([await can(USERS.viewer), await can(USERS.editor), await can(USERS.publisher), await can(USERS.owner)]).toEqual([false, false, false, true]);
  });
  it('passes along which platform the person named, only from the known list', async () => {
    const focus = async (q: string) => ((await (await get({ user: USERS.owner, workspace: WS_A }, q)).json()) as { focus: string | null }).focus;
    expect(await focus('&platform=tiktok')).toBe('tiktok');
    expect(await focus('&platform=%3Cscript%3E')).toBeNull();
  });
});
describe('the connections card', () => {
  const ctx = { router: { call: async () => ({ ok: false as const, error: { code: 'X', message: 'x' } }) }, knownHooks: () => [] };
  it('opens from the tool result, and not from an error', async () => {
    expect(await cardsFor('show_connections', { platform: 'tiktok' }, { type: 'connections', platforms: [] }, ctx)).toEqual([{ type: 'data-showCard', id: 'show-connections', data: { kind: 'connections' } }]);
    expect(await cardsFor('show_connections', {}, { type: 'error', error: { code: 'SERVER_UNAVAILABLE', message: 'x' } }, ctx)).toEqual([]);
  });
  it('is read-only for the agent: the studio-role tools stay off its allowlist', async () => {
    const { AGENT_TOOLS, STUDIO_ONLY_TOOLS } = await import('../src/lib/router/allowlist.ts');
    for (const t of ['auth_begin', 'auth_complete', 'disconnect', 'setup_status', 'set_simulation', 'save_app_credentials']) {
      expect(STUDIO_ONLY_TOOLS.has(t)).toBe(true);
      expect((AGENT_TOOLS.social as readonly string[]).includes(t)).toBe(false);
    }
  });
});
