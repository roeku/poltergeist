/** The workspace library: sync from the media server, search, tags, relations, and isolation between workspaces. */
import { beforeEach, describe, expect, it } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
const { getDb } = await import('../src/lib/db/client.ts');
const { asset, user, workspace } = await import('../src/lib/db/schema.ts');
const lib = await import('../src/lib/library.ts');

const V1 = 'a'.repeat(16);
const V2 = 'b'.repeat(16);
const CLIP = `clip_${'c'.repeat(16)}`;
const snapshot = (over: Record<string, unknown> = {}) => ({
  type: 'library',
  videos: [
    { video_id: V1, filename: 'podcast.mp4', origin: 'upload', duration_s: 3600, size_bytes: 5e8, has_audio: true, has_video: true, available: true, modified: 1_700_000_000 },
    { video_id: V2, filename: 'gameplay.mov', origin: 'import', duration_s: 900, size_bytes: 2e8, has_audio: true, has_video: true, available: true, modified: 1_700_000_100 },
  ],
  renders: [{ clip_id: CLIP, video_id: V1, second_video_id: V2, duration_s: 30, size_bytes: 1e7, start_s: 65, end_s: 95, layout: 'split', available: true, modified: 1_700_000_200 }],
  ...over,
});
const caller = (data: () => unknown) => ({ call: async () => ({ ok: true as const, data: data() as Record<string, unknown> }) });

beforeEach(async () => {
  const db = await getDb();
  await db.delete(asset);
  await db.insert(user).values([{ id: 'u1', name: 'U', email: 'u1@x.test' }, { id: 'u2', name: 'V', email: 'u2@x.test' }]).onConflictDoNothing();
  await db.insert(workspace).values([{ id: 'wsA', name: 'A' }, { id: 'wsB', name: 'B' }]).onConflictDoNothing();
});

describe('library', () => {
  it('registers uploads, imports and renders, and links a render to its sources', async () => {
    expect(await lib.syncLibrary(caller(snapshot), 'wsA', 'u1')).toEqual({ ok: true, videos: 2, renders: 1 });
    const all = await lib.listAssets('wsA');
    expect(all.map((a) => [a.kind, a.origin]).sort()).toEqual([['render', 'render'], ['video', 'import'], ['video', 'upload']]);
    const clip = all.find((a) => a.kind === 'render')!;
    expect(clip.name).toBe('Clip 1:05–1:35 from podcast.mp4 (split screen)');
    expect(clip.madeFrom.map((m) => m.name)).toEqual(['podcast.mp4', 'gameplay.mov']);
    expect(all.find((a) => a.name === 'podcast.mp4')!.usedBy).toHaveLength(1);
  });

  it('is idempotent and keeps names and tags people set', async () => {
    await lib.syncLibrary(caller(snapshot), 'wsA', 'u1');
    const pod = (await lib.listAssets('wsA', { q: 'podcast' }))[0]!;
    await lib.patchAsset('wsA', pod.id, { name: 'Ep 12 podcast', tags: ['Interview', 'interview', 'ep12'] });
    await lib.syncLibrary(caller(snapshot), 'wsA', 'u1');
    const all = await lib.listAssets('wsA');
    expect(all).toHaveLength(3);
    const again = all.find((a) => a.id === pod.id)!;
    expect(again.name).toBe('Ep 12 podcast');
    expect(again.tags).toEqual(['interview', 'ep12']);
  });

  it('searches by name or tag, by kind, and treats % and _ in the query as plain text', async () => {
    await lib.syncLibrary(caller(snapshot), 'wsA', 'u1');
    const g = (await lib.listAssets('wsA', { q: 'gameplay' }))[0]!;
    await lib.patchAsset('wsA', g.id, { tags: ['minecraft'] });
    expect((await lib.listAssets('wsA', { q: 'mineCRAFT' })).map((a) => a.name)).toEqual(['gameplay.mov']);
    expect((await lib.listAssets('wsA', { tag: 'minecraft' })).map((a) => a.name)).toEqual(['gameplay.mov']);
    expect(await lib.listAssets('wsA', { kind: 'render' })).toHaveLength(1);
    expect(await lib.listAssets('wsA', { q: '%' })).toEqual([]);
    expect(await lib.listAssets('wsA', { q: "'; drop table asset; --" })).toEqual([]);
  });

  it('marks files the server no longer lists as gone, and back when they return', async () => {
    await lib.syncLibrary(caller(snapshot), 'wsA', 'u1');
    await lib.syncLibrary(caller(() => snapshot({ videos: [snapshot().videos[0]], renders: [] })), 'wsA', 'u1');
    const byName = Object.fromEntries((await lib.listAssets('wsA')).map((a) => [a.name.slice(0, 8), a.available]));
    expect(byName).toMatchObject({ 'podcast.': true, 'gameplay': false });
    expect((await lib.listAssets('wsA', { kind: 'render' }))[0]!.available).toBe(false);
    await lib.syncLibrary(caller(snapshot), 'wsA', 'u1');
    expect((await lib.listAssets('wsA')).every((a) => a.available)).toBe(true);
  });

  it('keeps workspaces apart: nothing leaks and nothing can be edited across', async () => {
    await lib.syncLibrary(caller(snapshot), 'wsA', 'u1');
    await lib.syncLibrary(caller(() => snapshot({ videos: [snapshot().videos[1]], renders: [] })), 'wsB', 'u2');
    expect((await lib.listAssets('wsB')).map((a) => a.name)).toEqual(['gameplay.mov']);
    const aId = (await lib.listAssets('wsA', { q: 'podcast' }))[0]!.id;
    expect(await lib.patchAsset('wsB', aId, { tags: ['stolen'] })).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect((await lib.listAssets('wsA', { q: 'podcast' }))[0]!.tags).toEqual([]);
    expect((await lib.listAssets('wsB')).flatMap((a) => a.madeFrom)).toEqual([]);
  });

  it('reports a server host that does not answer without touching the table', async () => {
    const r = await lib.syncLibrary({ call: async () => ({ ok: false as const, error: { code: 'SERVER_UNAVAILABLE', message: 'down', server: 'media' } }) }, 'wsA', 'u1');
    expect(r).toMatchObject({ ok: false, code: 'SERVER_UNAVAILABLE' });
  });

  it('checks tags and ids at the edge', () => {
    expect(lib.assetPatch.safeParse({ tags: ['ok tag', 'a_b-c'] }).success).toBe(true);
    for (const bad of [{ tags: ['<script>'] }, { tags: [''] }, { tags: Array(13).fill('x') }, {}, { name: 'x', extra: 1 }]) expect(lib.assetPatch.safeParse(bad).success).toBe(false);
    expect(lib.ASSET_ID_RE.test('ast_' + '0'.repeat(20))).toBe(true);
    expect(lib.ASSET_ID_RE.test('ast_x')).toBe(false);
  });
});
