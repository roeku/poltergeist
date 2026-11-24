import { afterEach, describe, expect, it } from 'vitest';
import { buildContext } from '../src/context.ts';
import { fetchMetrics, type FetchInput } from '../src/fetch-metrics.ts';
import { timeseries } from '../src/snapshots.ts';
import { HOUR, T0, harness, tmpDir, type Harness } from './helpers.ts';
import { openAndMigrate } from '@poltergeist/shared';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { join } from 'node:path';

const input = (o: Partial<FetchInput> = {}): FetchInput => ({ window_days: 30, force_refresh: false, limit: 25, ...o });
const sig = new AbortController().signal;
let h: Harness;
afterEach(() => h?.api.stop());

describe('empty states', () => {
  it('returns an empty report, not an error, when the social database does not exist yet', async () => {
    h = await harness();
    const ctx = buildContext(openAndMigrate(':memory:', MIGRATIONS), {}, { socialDbPath: join(tmpDir(), 'nope.db') });
    const r = await fetchMetrics(ctx, input(), sig);
    expect(r.posts).toEqual([]);
    expect(r.errors).toEqual([]);
    expect(r.message).toMatch(/No posts/);
    expect(r.latest_snapshot_at).toBeNull();
  });

  it('returns an empty report when nothing was published in the window', async () => {
    h = await harness();
    h.social.addPost({ publishedAt: T0 - 40 * 24 * HOUR });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.posts).toEqual([]);
    expect(r.message).toMatch(/last 30 days/);
  });

  it('reports unknown or unpublished named drafts as NOT_FOUND entries and ignores the window for named drafts', async () => {
    h = await harness();
    const old = h.social.addPost({ publishedAt: T0 - 90 * 24 * HOUR, dryRun: true });
    const r = await fetchMetrics(h.ctx, input({ draft_ids: [old.id, 'd_ffffffffff'] }), sig);
    expect(r.posts.map((p) => p.draft_id)).toEqual([old.id]);
    expect(r.errors).toEqual([expect.objectContaining({ code: 'NOT_FOUND', draft_id: 'd_ffffffffff' })]);
  });
});

describe('synthetic metrics', () => {
  it('simulated posts get deterministic synthetic numbers and never touch the network', async () => {
    h = await harness();
    const a = h.social.addPost({ publishedAt: T0 - HOUR, dryRun: true, platform: 'youtube' });
    const b = h.social.addPost({ publishedAt: T0 - HOUR, dryRun: true, platform: 'x' });
    const r1 = await fetchMetrics(h.ctx, input(), sig);
    expect(r1.synthetic).toBe(true);
    expect(r1.posts.every((p) => p.synthetic && p.source === 'synthetic')).toBe(true);
    expect(h.api.requests).toHaveLength(0);
    const x = r1.posts.find((p) => p.draft_id === b.id)!;
    const yt = r1.posts.find((p) => p.draft_id === a.id)!;
    expect(x.metrics.avg_view_duration_s).toBeNull(); // X does not provide it
    expect(yt.metrics.avg_view_duration_s).not.toBeNull();
    // a second, independent run gives the same numbers
    const h2 = await harness();
    h2.social.addPost({ publishedAt: T0 - HOUR, dryRun: true, platform: 'x', id: b.id });
    const r2 = await fetchMetrics(h2.ctx, input(), sig);
    expect(r2.posts[0]!.metrics).toEqual(x.metrics);
    h2.api.stop();
  });

  it('demo mode makes every post synthetic even when it was not a dry run', async () => {
    h = await harness({ POLTERGEIST_DEMO: '1' });
    h.social.addPost({ publishedAt: T0 - HOUR, dryRun: false });
    h.social.connect('x');
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.posts[0]).toMatchObject({ synthetic: true, source: 'synthetic' });
    expect(h.api.requests).toHaveLength(0);
  });

  it('grows monotonically as time passes and accumulates snapshots', async () => {
    h = await harness();
    const p = h.social.addPost({ publishedAt: T0, dryRun: true });
    const views: number[] = [];
    for (let i = 0; i < 4; i++) {
      h.clock.now = T0 + i * 10 * 60 * 1000;
      const r = await fetchMetrics(h.ctx, input(), sig);
      views.push(r.posts[0]!.metrics.views!);
    }
    expect(views.every((v, i) => i === 0 || v >= views[i - 1]!)).toBe(true);
    expect(views.at(-1)).toBeGreaterThan(views[0]!);
    expect(timeseries(h.ctx.db, p.id)).toHaveLength(4);
  });
});

describe('live X metrics', () => {
  it('maps public metrics, prefers video views, sums reposts and quotes, leaves duration null', async () => {
    h = await harness();
    h.social.connect('x', { token: 'xtoken' });
    const p = h.social.addPost({ platform: 'x', publishedAt: T0 - 5 * HOUR, postId: '111' });
    const q = h.social.addPost({ platform: 'x', publishedAt: T0 - 4 * HOUR, postId: '222' });
    h.api.tweets['111'] = { public_metrics: { impression_count: 1000, like_count: 10, reply_count: 2, retweet_count: 3, quote_count: 1 }, mediaViews: 640 };
    h.api.tweets['222'] = { public_metrics: { impression_count: 50, like_count: 0, reply_count: 0, retweet_count: 0, quote_count: 0 } };
    const r = await fetchMetrics(h.ctx, input(), sig);
    const a = r.posts.find((x) => x.draft_id === p.id)!;
    const b = r.posts.find((x) => x.draft_id === q.id)!;
    expect(a).toMatchObject({ source: 'live', synthetic: false, stale: false });
    expect(a.metrics).toEqual({ views: 640, likes: 10, replies: 2, shares: 4, avg_view_duration_s: null, avg_view_pct: null });
    expect(b.metrics.views).toBe(50);
    expect(b.metrics.likes).toBe(0); // a real zero stays zero
    expect(h.api.requests[0]!.authorization).toBe('Bearer xtoken');
    expect(h.api.requests).toHaveLength(1); // one batched call
    expect(a.age_hours).toBeCloseTo(5, 5);
  });

  it('keeps fields X does not return as null, never zero', async () => {
    h = await harness();
    h.social.connect('x');
    const a = h.social.addPost({ platform: 'x', publishedAt: T0 - HOUR, postId: '1' });
    const b = h.social.addPost({ platform: 'x', publishedAt: T0 - 2 * HOUR, postId: '2' });
    h.api.tweets['1'] = { public_metrics: { like_count: 4 } }; // everything else absent
    h.api.tweets['2'] = {}; // no public_metrics at all
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.posts.find((p) => p.draft_id === a.id)!.metrics).toEqual({ views: null, likes: 4, replies: null, shares: null, avg_view_duration_s: null, avg_view_pct: null });
    expect(r.posts.find((p) => p.draft_id === b.id)!.metrics).toEqual({ views: null, likes: null, replies: null, shares: null, avg_view_duration_s: null, avg_view_pct: null });
  });

  it('a post missing from the response keeps null metrics and is flagged', async () => {
    h = await harness();
    h.social.connect('x');
    h.social.addPost({ platform: 'x', publishedAt: T0 - HOUR, postId: '999' });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.posts[0]).toMatchObject({ source: 'none', stale: true, metrics: { views: null, likes: null } });
    expect(r.posts[0]!.notes).toContain('not_found_on_platform');
  });
});

describe('live YouTube metrics', () => {
  it('uses Data API stats, adds Analytics fields for old posts, and marks new posts analytics_pending', async () => {
    h = await harness();
    h.social.connect('youtube');
    const old = h.social.addPost({ platform: 'youtube', publishedAt: T0 - 5 * 24 * HOUR, postId: 'vidOld' });
    const fresh = h.social.addPost({ platform: 'youtube', publishedAt: T0 - 2 * HOUR, postId: 'vidNew' });
    h.api.videos.vidOld = { viewCount: '1200', likeCount: '80', commentCount: '9' };
    h.api.videos.vidNew = { viewCount: '30', commentCount: '0' }; // likes hidden
    h.api.analytics.vidOld = [14, 17.5, 62.3];
    const r = await fetchMetrics(h.ctx, input(), sig);
    const o = r.posts.find((p) => p.draft_id === old.id)!;
    const f = r.posts.find((p) => p.draft_id === fresh.id)!;
    expect(o.metrics).toEqual({ views: 1200, likes: 80, replies: 9, shares: 14, avg_view_duration_s: 17.5, avg_view_pct: 62.3 });
    expect(f.metrics).toEqual({ views: 30, likes: null, replies: 0, shares: null, avg_view_duration_s: null, avg_view_pct: null });
    expect(f.notes).toContain('analytics_pending');
    expect(h.api.count('/v2/reports')).toBe(1); // none for the fresh post
  });

  it('reads each post with the token of the account it was published as (Req 29.1)', async () => {
    h = await harness();
    h.social.connect('youtube', { accountId: 'UCone', token: 'tok_one' });
    h.social.connect('youtube', { accountId: 'UCtwo', token: 'tok_two' });
    h.social.addPost({ platform: 'youtube', publishedAt: T0 - 2 * HOUR, postId: 'vA', accountId: 'UCone' });
    h.social.addPost({ platform: 'youtube', publishedAt: T0 - 2 * HOUR, postId: 'vB', accountId: 'UCtwo' });
    h.api.videos.vA = { viewCount: '1', likeCount: '0', commentCount: '0' };
    h.api.videos.vB = { viewCount: '2', likeCount: '0', commentCount: '0' };
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors).toEqual([]);
    const byToken = (t: string) => h.api.requests.filter((q) => q.url.includes('/youtube/v3/videos') && q.authorization === `Bearer ${t}`).map((q) => q.url);
    expect(byToken('tok_one').join()).toContain('vA');
    expect(byToken('tok_one').join()).not.toContain('vB');
    expect(byToken('tok_two').join()).toContain('vB');
  });

  it('keeps Data API numbers when the Analytics API is unavailable', async () => {
    h = await harness();
    h.social.connect('youtube');
    h.social.addPost({ platform: 'youtube', publishedAt: T0 - 5 * 24 * HOUR, postId: 'v1' });
    h.api.videos.v1 = { viewCount: '10', likeCount: '1', commentCount: '0' };
    h.api.analyticsStatus = 403;
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.posts[0]!.metrics).toMatchObject({ views: 10, shares: null, avg_view_duration_s: null });
    expect(r.posts[0]!.notes).toContain('analytics_unavailable');
    expect(r.errors).toEqual([]);
  });
});

describe('snapshot reuse', () => {
  it('reuses a snapshot younger than 5 minutes, refetches after, and force_refresh bypasses', async () => {
    h = await harness();
    h.social.connect('x');
    h.social.addPost({ platform: 'x', publishedAt: T0 - HOUR, postId: '1' });
    h.api.tweets['1'] = { public_metrics: { impression_count: 5, like_count: 1, reply_count: 0, retweet_count: 0, quote_count: 0 } };
    await fetchMetrics(h.ctx, input(), sig);
    h.clock.now += 2 * 60 * 1000;
    const again = await fetchMetrics(h.ctx, input(), sig);
    expect(again.posts[0]!.source).toBe('cached');
    expect(h.api.count('/2/tweets')).toBe(1);
    await fetchMetrics(h.ctx, input({ force_refresh: true }), sig);
    expect(h.api.count('/2/tweets')).toBe(2);
    h.clock.now += 6 * 60 * 1000;
    await fetchMetrics(h.ctx, input(), sig);
    expect(h.api.count('/2/tweets')).toBe(3);
  });
});

describe('failure handling', () => {
  async function withStoredSnapshot() {
    h = await harness();
    h.social.connect('x');
    const p = h.social.addPost({ platform: 'x', publishedAt: T0 - HOUR, postId: '1' });
    h.api.tweets['1'] = { public_metrics: { impression_count: 77, like_count: 7, reply_count: 1, retweet_count: 0, quote_count: 0 } };
    await fetchMetrics(h.ctx, input(), sig);
    h.clock.now += 10 * 60 * 1000;
    return p;
  }

  it('on 429 returns stored snapshots with stale=true, the retry time, and the latest snapshot time', async () => {
    await withStoredSnapshot();
    h.api.force = () => ({ status: 429, headers: { 'retry-after': '90' } });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.stale).toBe(true);
    expect(r.posts[0]).toMatchObject({ source: 'stored', stale: true, metrics: { views: 77 } });
    expect(r.errors).toEqual([expect.objectContaining({ code: 'RATE_LIMITED', platform: 'x', retry_after_s: 90 })]);
    expect(r.latest_snapshot_at).toBe(new Date(T0).toISOString());
  });

  it('with NEEDS_REAUTH returns stored data and an AUTH_REQUIRED entry without calling the platform', async () => {
    await withStoredSnapshot();
    h.social.connect('x', { state: 'NEEDS_REAUTH' });
    const before = h.api.requests.length;
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors).toEqual([expect.objectContaining({ code: 'AUTH_REQUIRED', platform: 'x', refresh_needed: false })]);
    expect(r.posts[0]).toMatchObject({ source: 'stored', stale: true });
    expect(h.api.requests.length).toBe(before);
  });

  it('with an expired token asks for a refresh and does not call the platform', async () => {
    await withStoredSnapshot();
    h.social.connect('x', { expiresAt: h.clock.now - 1000 });
    const before = h.api.requests.length;
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors).toEqual([expect.objectContaining({ code: 'AUTH_REQUIRED', refresh_needed: true })]);
    expect(h.api.requests.length).toBe(before);
  });

  it('a platform 401 also asks for a refresh', async () => {
    await withStoredSnapshot();
    h.api.force = () => ({ status: 401 });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors).toEqual([expect.objectContaining({ code: 'AUTH_REQUIRED', refresh_needed: true })]);
  });

  it('other platform errors become PLATFORM_ERROR with a category', async () => {
    await withStoredSnapshot();
    h.api.force = () => ({ status: 500 });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors).toEqual([expect.objectContaining({ code: 'PLATFORM_ERROR', category: 'http_500' })]);
    expect(r.posts[0]!.metrics.views).toBe(77);
  });

  it('an unconnected platform with no stored data gives null metrics and an error entry', async () => {
    h = await harness();
    h.social.addPost({ platform: 'x', publishedAt: T0 - HOUR });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.posts[0]).toMatchObject({ source: 'none', snapshot_at: null, metrics: { views: null } });
    expect(r.errors[0]).toMatchObject({ code: 'AUTH_REQUIRED' });
  });

  it('without POLTERGEIST_SECRET_KEY it reports AUTH_REQUIRED instead of crashing', async () => {
    h = await harness({ POLTERGEIST_SECRET_KEY: '' });
    h.social.connect('x');
    h.social.addPost({ platform: 'x', publishedAt: T0 - HOUR });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors[0]).toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(r.errors[0]!.message).toMatch(/SECRET_KEY/);
  });

  it('propagates cancellation instead of swallowing it', async () => {
    h = await harness();
    h.social.connect('x');
    h.social.addPost({ platform: 'x', publishedAt: T0 - HOUR, postId: '1' });
    const ac = new AbortController();
    ac.abort();
    await expect(fetchMetrics(h.ctx, input(), ac.signal)).rejects.toThrow();
  });
});

describe('access to the social database', () => {
  it('the connections view hides refresh tokens, and the handle is read-only', async () => {
    h = await harness();
    h.social.connect('x');
    const { openReadOnly } = await import('@poltergeist/shared');
    const ro = openReadOnly(h.social.path);
    const cols = (ro.prepare('PRAGMA table_info(v_connections_v1)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).not.toContain('refresh_token_enc');
    expect(JSON.stringify(ro.prepare('SELECT * FROM v_connections_v1').all())).not.toContain('refresh-secret');
    expect(() => ro.exec("DELETE FROM posts")).toThrow();
    ro.close();
  });
});
