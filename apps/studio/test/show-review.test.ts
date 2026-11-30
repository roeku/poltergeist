/** show_review_queue: the draft queue as the agent reads it, and the card it opens. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { expectNoSecrets, internalRequest, seedWorkspaces, USERS, WS_A, WS_B } from './show-helpers.ts';
const seen: string[] = [];
const draft = (n: number, ws: string) => ({
  id: `d_${String(n).padStart(10, '0')}`, platform: 'youtube', account_id: 'UC1', account: { id: `acct_${'a'.repeat(16)}`, handle: `${ws} channel`, state: 'connected' },
  caption: `Caption ${n} of ${ws}`, hashtags: [], title: `Title ${n} of ${ws}`, privacy: 'private', tiktok: null, meta: null, state: 'PENDING_APPROVAL', rev: 1, content_hash: 'h',
  clip_id: 'c', clip_path: '/x/clips/clip_1.mp4', char_count: 5, char_limit: 5000, simulated: false, warnings: [], created_at: `2026-12-0${n}T10:00:00.000Z`, updated_at: '',
});
vi.mock('../src/lib/hosted/mcp.ts', () => ({
  callerFor: (target: string) => ({
    call: async (_server: string, tool: string) => {
      seen.push(`${target}:${tool}`);
      return { ok: true as const, data: { type: 'draft_list', drafts: target === 'wsA' ? [draft(2, 'wsA'), draft(1, 'wsA')] : [draft(3, 'wsB')] } };
    },
  }),
}));
const route = await import('../src/app/api/internal/show/route.ts');
const { cardsFor } = await import('../src/lib/agent/cards.ts');
beforeAll(seedWorkspaces);
const get = async (who: Parameters<typeof internalRequest>[1], kind = 'review', auth = true) => route.GET(internalRequest(`/api/internal/show?kind=${kind}`, who, auth));
describe('/api/internal/show?kind=review', () => {
  it('lists the workspace’s waiting drafts, oldest first, with nothing that looks like a secret', async () => {
    const r = await get({ user: USERS.publisher, workspace: WS_A });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { type: string; count: number; can_act: boolean; items: { title: string }[] };
    expect(body.type).toBe('review_queue');
    expect(body.items.map((i) => i.title)).toEqual(['Title 1 of wsA', 'Title 2 of wsA']);
    expectNoSecrets(body);
  });
  it('is scoped: the social server is asked as the turn’s workspace, and a member of another workspace is refused', async () => {
    seen.length = 0;
    await get({ user: USERS.owner, workspace: WS_A });
    expect(seen).toEqual(['wsA:list_drafts']);
    const other = await get({ user: USERS.outsider, workspace: WS_A });
    expect(other.status).toBe(403);
    const theirs = await get({ user: USERS.outsider, workspace: WS_B });
    expect(((await theirs.json()) as { items: { title: string }[] }).items.map((i) => i.title)).toEqual(['Title 3 of wsB']);
    expect(seen).toEqual(['wsA:list_drafts', 'wsB:list_drafts']);
  });
  it('tells the model whether the person can act: viewers and editors cannot approve', async () => {
    const can = async (user: string) => ((await (await get({ user, workspace: WS_A })).json()) as { can_act: boolean }).can_act;
    expect([await can(USERS.viewer), await can(USERS.editor), await can(USERS.publisher), await can(USERS.owner)]).toEqual([false, false, true, true]);
  });
  it('needs the service token, and refuses unknown cards', async () => {
    expect((await get({ user: USERS.owner, workspace: WS_A }, 'review', false)).status).toBe(401);
    expect((await get({ user: USERS.owner, workspace: WS_A }, 'approve')).status).toBe(400);
  });
});
describe('the review card', () => {
  it('is built from the tool’s result, and an error opens nothing', async () => {
    const ctx = { router: { call: async () => ({ ok: false as const, error: { code: 'X', message: 'x' } }) }, knownHooks: () => [] };
    expect(await cardsFor('show_review_queue', {}, { type: 'review_queue', count: 2, items: [] }, ctx)).toEqual([{ type: 'data-showCard', id: 'show-review', data: { kind: 'review' } }]);
    expect(await cardsFor('show_review_queue', {}, { type: 'error', error: { code: 'SERVER_UNAVAILABLE', message: 'down' } }, ctx)).toEqual([]);
  });
});
