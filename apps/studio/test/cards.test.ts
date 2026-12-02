import { describe, expect, it } from 'vitest';
import { cardsFor, clipRelPath, type CardContext } from '../src/lib/agent/cards.ts';

const ctx = (over: Partial<CardContext> = {}, compare: unknown = null): CardContext => ({
  router: { call: async () => (compare ? { ok: true, data: compare as Record<string, unknown> } : { ok: false, error: { code: 'X', message: 'x' } }) } as never,
  knownHooks: () => [],
  ...over,
});

describe('clipRelPath', () => {
  it("returns the path inside the user's clips folder, whatever the server's output setting", () => {
    expect(clipRelPath('/srv/data/users/local/clips/clip_a.mp4')).toBe('clip_a.mp4');
    expect(clipRelPath('/Users/me/poltergeist/data/users/b1946ac9-2c0d/clips/sub/clip_a.mp4')).toBe('sub/clip_a.mp4');
    expect(clipRelPath('~/Developer/lab/poltergeist/data/users/local/clips/clip_4691d85731509ad8.mp4')).toBe('clip_4691d85731509ad8.mp4');
    expect(clipRelPath('clips/clip_a.mp4')).toBe('clip_a.mp4');
    expect(clipRelPath('clip_a.srt')).toBe('clip_a.srt');
  });
  it('refuses anything outside a clips folder or with an unsafe segment', () => {
    expect(clipRelPath('/data/clips-evil/b.mp4')).toBeNull();
    expect(clipRelPath('/etc/passwd')).toBeNull();
    expect(clipRelPath('/data/users/x/clips/')).toBeNull();
    expect(clipRelPath('../x.mp4')).toBeNull();
    expect(clipRelPath('~/notes.mp4')).toBeNull();
    expect(clipRelPath('clips/../x.mp4')).toBeNull();
    expect(clipRelPath('/data/users/x/clips/a b.mp4')).toBeNull();
    expect(clipRelPath(null)).toBeNull();
  });
});

describe('cardsFor', () => {
  it('makes no card from an error or an unknown result', async () => {
    expect(await cardsFor('render_clip', {}, { type: 'error', error: {} }, ctx())).toEqual([]);
    expect(await cardsFor('echo', {}, { type: 'x' }, ctx())).toEqual([]);
    expect(await cardsFor('render_clip', {}, 'text', ctx())).toEqual([]);
  });
  it('attaches the hook score to a rendered clip when the range matches within half a second', async () => {
    const clip = { type: 'clip', clip_id: 'cl1', video_id: 'v', title: null, path: '/data/clips/c.mp4', srt_path: '/data/clips/c.srt', duration_s: 20, size_bytes: 10, start_s: 10.2, end_s: 30, reframe_used: 'center', profile: 'default', notes: [] };
    const hit = await cardsFor('render_clip', {}, clip, ctx({ knownHooks: () => [{ startS: 10, endS: 30.1, score: 77 }] }));
    expect(hit[0]).toMatchObject({ type: 'data-clipCard', id: 'clip-cl1', data: { fileName: 'c.mp4', srtName: 'c.srt', score: 77 } });
    const miss = await cardsFor('render_clip', {}, clip, ctx({ knownHooks: () => [{ startS: 12, endS: 30, score: 77 }] }));
    expect(miss[0]!.data).toMatchObject({ score: null });
  });
  it('makes an explainer card with the new source id and the file in the clips folder', async () => {
    const r = { type: 'explainer', explainer_id: 'explainer_' + 'a'.repeat(16), video_id: 'b'.repeat(16), title: 'Five ghosts', path: '/data/clips/explainer_aaaaaaaaaaaaaaaa.mp4', duration_s: 144.5, size_bytes: 9e6, width: 1920, height: 1080, scenes: 38, notes: ['n'] };
    const [c] = await cardsFor('render_explainer', {}, r, ctx());
    expect(c).toMatchObject({ type: 'data-explainerCard', id: 'explainer-explainer_aaaaaaaaaaaaaaaa', data: { videoId: 'b'.repeat(16), fileName: 'explainer_aaaaaaaaaaaaaaaa.mp4', width: 1920, height: 1080, scenes: 38 } });
    expect(await cardsFor('render_explainer', {}, { type: 'error', error: {} }, ctx())).toEqual([]);
  });
  it('gives one stable card id per draft, so an edit replaces the card', async () => {
    const draft = { id: 'd_0123456789', platform: 'x', account_id: 'a', caption: 'c', hashtags: [], title: null, privacy: 'private', state: 'APPROVED', rev: 2, content_hash: 'h', clip_id: 'c', clip_path: '/data/clips/c.mp4', char_count: 1, char_limit: 280, simulated: true, warnings: [] };
    for (const tool of ['create_draft', 'update_draft', 'get_draft']) {
      expect((await cardsFor(tool, {}, { type: 'draft', draft }, ctx()))[0]).toMatchObject({ id: 'draft-d_0123456789', data: { state: 'APPROVED', simulated: true } });
    }
  });
  it('builds the séance table from compare_posts, not from the model report', async () => {
    const cmp = { sample_size: 1, small_sample: true, synthetic: true, message: 'Too few', rows: [{ rank: 1, draft_id: 'd_1', platform: 'x', title: null, caption_excerpt: 'hi', value: 99, per_hour: 3, engagement_rate: 0.1, synthetic: true }] };
    const report = { top_finding: 'Short wins', findings: [{ text: 'a', support: 'supported' }, { text: 'b', support: 'nonsense' }], recommendations: [{ duration_s: 22, opening_style: 'question', reason: 'r' }], rows: [{ value: 1e9 }] };
    const [c] = await cardsFor('save_seance', { window_days: 7, rank_by: 'views', report }, { type: 'seance_saved', seance_id: 's_1' }, ctx({}, cmp));
    expect(c).toMatchObject({ type: 'data-seanceCard', data: { seanceId: 's_1', smallSample: true, topFinding: 'Short wins' } });
    const d = (c as { data: { rows: { value: number }[]; findings: { support: string }[]; recommendations: { text: string }[] } }).data;
    expect(d.rows).toHaveLength(1);
    expect(d.rows[0]!.value).toBe(99);
    expect(d.findings.map((f) => f.support)).toEqual(['supported', 'speculation']); // unknown support never counts as supported
    expect(d.recommendations[0]!.text).toBe('22 s, question');
  });
  it('still shows a séance card when the table cannot be loaded, and says so', async () => {
    const [c] = await cardsFor('save_seance', { window_days: 7, rank_by: 'views', report: {} }, { type: 'seance_saved', seance_id: 's_1' }, ctx());
    expect((c as { data: { rows: unknown[]; message: string } }).data).toMatchObject({ rows: [], message: expect.stringContaining('could not') });
  });
});

describe('draft card for Instagram and Facebook', () => {
  it('carries the AI label setting and no TikTok settings', async () => {
    const { draftCard } = await import('../src/lib/agent/cards.ts');
    const base = { id: 'd_0123456789', account_id: '1789', caption: 'hi', hashtags: [], state: 'PENDING_APPROVAL', rev: 1, content_hash: 'h', clip_id: 'c', clip_path: '/x/clip.mp4', char_count: 2, char_limit: 2200, simulated: true, warnings: [] };
    const ig = draftCard({ ...base, platform: 'instagram', meta: { ai_generated: true } });
    expect(ig?.data).toMatchObject({ platform: 'instagram', meta: { aiGenerated: true }, tiktok: null });
    expect(draftCard({ ...base, platform: 'facebook', meta: {} })?.data.meta).toEqual({ aiGenerated: false });
    expect(draftCard({ ...base, platform: 'x', meta: null })?.data.meta).toBeNull();
    expect(draftCard({ ...base, platform: 'myspace' })).toBeNull();
  });
});
