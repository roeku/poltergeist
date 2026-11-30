/** show_library: the workspace library as the agent reads it, scoped to the workspace, and the card it opens. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { expectNoSecrets, internalRequest, seedWorkspaces, USERS, WS_A, WS_B } from './show-helpers.ts';
const snapshot = (video: string, name: string) => ({ type: 'library', videos: [{ video_id: video, filename: name, origin: 'upload', duration_s: 600, size_bytes: 1e8, has_audio: true, has_video: true, available: true, modified: 1_700_000_000, path: '/srv/private/secret-folder/x.mp4' }], renders: [] });
vi.mock('../src/lib/hosted/mcp.ts', () => ({
  callerFor: (scope: string) => ({ call: async () => ({ ok: true as const, data: scope === 'wsA' ? snapshot('a'.repeat(16), 'podcast.mp4') : snapshot('b'.repeat(16), 'private-b.mp4') }) }),
}));
const route = await import('../src/app/api/internal/show/route.ts');
const lib = await import('../src/lib/library.ts');
const { cardsFor } = await import('../src/lib/agent/cards.ts');
beforeAll(async () => {
  await seedWorkspaces();
  const caller = (scope: string) => ({ call: async () => ({ ok: true as const, data: (scope === 'wsA' ? snapshot('a'.repeat(16), 'podcast.mp4') : snapshot('b'.repeat(16), 'private-b.mp4')) as Record<string, unknown> }) });
  await lib.syncLibrary(caller('wsA'), WS_A, USERS.owner);
  await lib.syncLibrary(caller('wsB'), WS_B, USERS.outsider);
  const pod = (await lib.listAssets(WS_A))[0]!;
  await lib.patchAsset(WS_A, pod.id, { tags: ['interview'] });
});
const get = async (who: Parameters<typeof internalRequest>[1], q = '') => {
  const r = await route.GET(internalRequest(`/api/internal/show?kind=library${q}`, who));
  return { status: r.status, body: (await r.json()) as { type: string; can_act: boolean; items: { name: string; tags: string[]; video_id?: string }[]; query: string | null; tags: string[] } };
};
describe('/api/internal/show?kind=library', () => {
  it('lists this workspace’s assets only, with names, tags and the id the media tools take', async () => {
    const { body } = await get({ user: USERS.owner, workspace: WS_A });
    expect(body.type).toBe('library');
    expect(body.items.map((i) => i.name)).toEqual(['podcast.mp4']);
    expect(body.items[0]).toMatchObject({ tags: ['interview'], video_id: 'a'.repeat(16) });
    expect(JSON.stringify(body)).not.toContain('private-b');
    expect(JSON.stringify(body)).not.toContain('/srv/private');
    expectNoSecrets(body);
    expect((await get({ user: USERS.outsider, workspace: WS_B })).body.items.map((i) => i.name)).toEqual(['private-b.mp4']);
  });
  it('refuses someone who is not in the workspace', async () => {
    expect((await get({ user: USERS.outsider, workspace: WS_A })).status).toBe(403);
  });
  it('filters by words and tags, and echoes what it filtered by', async () => {
    expect((await get({ user: USERS.owner, workspace: WS_A }, '&query=pod')).body).toMatchObject({ query: 'pod', count: 1 });
    expect((await get({ user: USERS.owner, workspace: WS_A }, '&query=nothing')).body.items).toEqual([]);
    expect((await get({ user: USERS.owner, workspace: WS_A }, '&tags=Interview')).body).toMatchObject({ tags: ['interview'], count: 1 });
    expect((await get({ user: USERS.owner, workspace: WS_A }, '&tags=interview,music')).body.items).toEqual([]);
  });
  it('tells the model viewers can look but not edit tags', async () => {
    expect((await get({ user: USERS.viewer, workspace: WS_A })).body.can_act).toBe(false);
    expect((await get({ user: USERS.editor, workspace: WS_A })).body.can_act).toBe(true);
  });
});
describe('the library card', () => {
  const ctx = { router: { call: async () => ({ ok: false as const, error: { code: 'X', message: 'x' } }) }, knownHooks: () => [] };
  it('opens with the query and tags the tool used, cleaned', async () => {
    const [c] = await cardsFor('show_library', {}, { type: 'library', query: 'pod', tags: ['interview', 3, 'x'.repeat(50)] }, ctx);
    expect(c).toEqual({ type: 'data-showCard', id: 'show-library', data: { kind: 'library', query: 'pod', tags: ['interview', 'x'.repeat(32)] } });
    expect(await cardsFor('show_library', {}, { type: 'error', error: { code: 'X', message: 'x' } }, ctx)).toEqual([]);
  });
});
