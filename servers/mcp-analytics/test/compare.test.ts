import { afterEach, describe, expect, it } from 'vitest';
import { comparePosts } from '../src/compare.ts';
import { insertSnapshot } from '../src/snapshots.ts';
import { HOUR, T0, harness, type Harness } from './helpers.ts';
import type { MetricSet, Platform } from '../src/platforms/types.ts';

let h: Harness;
afterEach(() => h?.api.stop());

const base: MetricSet = { views: null, likes: null, replies: null, shares: null, avg_view_duration_s: null, avg_view_pct: null };

async function seed(posts: { m: Partial<MetricSet>; age: number; platform?: Platform; synthetic?: boolean; clip?: string }[]) {
  h = await harness();
  return posts.map((p) => {
    const post = h.social.addPost({ platform: p.platform ?? 'youtube', publishedAt: T0 - p.age * HOUR, clipId: p.clip });
    insertSnapshot(h.ctx.db, { draft_id: post.id, platform: post.platform, taken_at: T0, age_hours: p.age, metrics: { ...base, ...p.m }, synthetic: p.synthetic ?? false, source: 'test' });
    return post;
  });
}
const cmp = (o: Partial<Parameters<typeof comparePosts>[1]> = {}) => comparePosts(h.ctx, { window_days: 30, rank_by: 'views', normalize_by_hours: true, limit: 25, ...o });

describe('compare_posts', () => {
  it('ranks by views per hour since publication, not raw views', async () => {
    const [slow, fast, mid] = await seed([{ m: { views: 1000 }, age: 100 }, { m: { views: 600 }, age: 10 }, { m: { views: 600 }, age: 50 }]);
    const r = cmp();
    expect(r.rows.map((x) => x.draft_id)).toEqual([fast!.id, mid!.id, slow!.id]);
    expect(r.rows[0]).toMatchObject({ rank: 1, value: 600, per_hour: 60 });
    expect(r.normalized).toBe(true);
    const raw = cmp({ normalize_by_hours: false });
    expect(raw.rows.map((x) => x.draft_id)).toEqual([slow!.id, fast!.id, mid!.id]);
    expect(raw.normalized).toBe(false);
  });

  it('floors age at one hour so a brand-new post does not dominate', async () => {
    const [young] = await seed([{ m: { views: 10 }, age: 0.01 }, { m: { views: 5 }, age: 5 }, { m: { views: 4 }, age: 5 }]);
    expect(cmp().rows[0]!.draft_id).toBe(young!.id);
    expect(cmp().rows[0]!.per_hour).toBe(10);
  });

  it('excludes posts whose metric is null from the ranking and lists them as unranked', async () => {
    const [a, b, c] = await seed([{ m: { views: 10, likes: 1 }, age: 5 }, { m: { views: 20, likes: null }, age: 5 }, { m: { views: 30, likes: 0 }, age: 5 }]);
    const r = cmp({ rank_by: 'likes' });
    expect(r.rows.map((x) => x.draft_id)).toEqual([a!.id, c!.id]);
    expect(r.unranked).toEqual([{ draft_id: b!.id, reason: expect.stringContaining('likes') }]);
    expect(r.sample_size).toBe(2);
  });

  it('flags samples smaller than 3 and says conclusions are not supported', async () => {
    await seed([{ m: { views: 10 }, age: 5 }, { m: { views: 20 }, age: 5 }]);
    const r = cmp();
    expect(r.small_sample).toBe(true);
    expect(r.message).toMatch(/too few/);
  });

  it('does not flag three or more', async () => {
    await seed([{ m: { views: 1 }, age: 5 }, { m: { views: 2 }, age: 5 }, { m: { views: 3 }, age: 5 }]);
    expect(cmp().small_sample).toBe(false);
    expect(cmp().message).toBeNull();
  });

  it('does not divide ratio metrics by hours and says so', async () => {
    await seed([{ m: { avg_view_pct: 50 }, age: 100 }, { m: { avg_view_pct: 40 }, age: 1 }, { m: { avg_view_pct: 60 }, age: 10 }]);
    const r = cmp({ rank_by: 'avg_view_pct' });
    expect(r.normalized).toBe(false);
    expect(r.rows.map((x) => x.value)).toEqual([60, 50, 40]);
    expect(r.rows[0]!.per_hour).toBeNull();
    expect(r.message).toMatch(/not divided/);
  });

  it('computes engagement rate and treats missing views as unranked', async () => {
    const [a, , c] = await seed([
      { m: { views: 100, likes: 10, replies: 5, shares: 5 }, age: 5 },
      { m: { views: null, likes: 10 }, age: 5 },
      { m: { views: 1000, likes: 10 }, age: 5 },
    ]);
    const r = cmp({ rank_by: 'engagement_rate' });
    expect(r.rows.map((x) => x.draft_id)).toEqual([a!.id, c!.id]);
    expect(r.rows[0]!.engagement_rate).toBeCloseTo(0.2);
    expect(r.unranked).toHaveLength(1);
  });

  it('joins logged clip features and returns null for clips without any', async () => {
    const [a, b] = await seed([{ m: { views: 9 }, age: 5, clip: 'clipA' }, { m: { views: 8 }, age: 5, clip: 'clipB' }]);
    h.ctx.db.prepare('INSERT INTO clip_features VALUES (?,?,?,?,?)').run('clipA', '{"score":88,"opening":"question"}', '{"loudness":1.2}', 31.5, T0);
    const r = cmp();
    expect(r.rows.find((x) => x.draft_id === a!.id)!.clip).toEqual({ duration_s: 31.5, hook: { score: 88, opening: 'question' }, signals: { loudness: 1.2 } });
    expect(r.rows.find((x) => x.draft_id === b!.id)!.clip).toBeNull();
  });

  it('marks synthetic rows and the overall flag', async () => {
    await seed([{ m: { views: 3 }, age: 5, synthetic: true }, { m: { views: 2 }, age: 5 }]);
    const r = cmp();
    expect(r.synthetic).toBe(true);
    expect(r.rows.map((x) => x.synthetic).sort()).toEqual([false, true]);
  });

  it('reports posts that have no snapshot yet, and the empty window', async () => {
    h = await harness();
    const p = h.social.addPost({ publishedAt: T0 - HOUR });
    expect(cmp().unranked).toEqual([{ draft_id: p.id, reason: expect.stringContaining('fetch_metrics') }]);
    const h2 = await harness();
    const r = comparePosts(h2.ctx, { window_days: 7, rank_by: 'views', normalize_by_hours: true, limit: 5 });
    expect(r.message).toMatch(/No posts/);
    expect(r.rows).toEqual([]);
    h2.api.stop();
  });

  it('breaks ties deterministically', async () => {
    await seed([{ m: { views: 10 }, age: 5 }, { m: { views: 10 }, age: 5 }, { m: { views: 10 }, age: 5 }]);
    const ids = cmp().rows.map((x) => x.draft_id);
    expect(ids).toEqual([...ids].sort());
  });
});
