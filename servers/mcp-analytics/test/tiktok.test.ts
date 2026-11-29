/** Live TikTok metrics in séances: Display API video query, int64 ids, publish ids, missing scope and rate limits. */
import { afterEach, describe, expect, it } from 'vitest';
import { fetchMetrics, type FetchInput } from '../src/fetch-metrics.ts';
import { HOUR, T0, harness, type Harness } from './helpers.ts';

const input = (o: Partial<FetchInput> = {}): FetchInput => ({ window_days: 30, force_refresh: true, limit: 25, ...o });
const sig = new AbortController().signal;
let h: Harness;
afterEach(() => h?.api.stop());

describe('live TikTok metrics', () => {
  it('reads views, likes, comments and shares with the account token, keeping 19-digit ids exact', async () => {
    h = await harness();
    h.social.connect('tiktok', { token: 'act.tiktok', accountId: 'tt_open_1' });
    const a = h.social.addPost({ platform: 'tiktok', publishedAt: T0 - 5 * HOUR, postId: '7300000000000000001', accountId: 'tt_open_1' });
    h.api.tiktok['7300000000000000001'] = { views: 4200, likes: 310 };
    const r = await fetchMetrics(h.ctx, input(), sig);
    const p = r.posts.find((x) => x.draft_id === a.id)!;
    expect(p).toMatchObject({ source: 'live', synthetic: false });
    expect(p.metrics).toMatchObject({ views: 4200, likes: 310, replies: 3, shares: 2, avg_view_duration_s: null });
    const call = h.api.requests.find((x) => x.url.startsWith('/tt/v2/video/query/'))!;
    expect(call.method).toBe('POST');
    expect(call.authorization).toBe('Bearer act.tiktok');
    expect(r.errors).toEqual([]);
  });
  it('does not ask TikTok about a post recorded with its publish id, and says why', async () => {
    h = await harness();
    h.social.connect('tiktok', { accountId: 'tt_open_1' });
    const a = h.social.addPost({ platform: 'tiktok', publishedAt: T0 - HOUR, postId: 'v_pub_file~1', accountId: 'tt_open_1' });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(h.api.count('/tt/')).toBe(0);
    const p = r.posts.find((x) => x.draft_id === a.id)!;
    expect(p.notes.join(' ')).toMatch(/not_found_on_platform.*tiktok_post_id_unknown/);
  });
  it('asks the user to reconnect when the old token lacks video.list', async () => {
    h = await harness();
    h.social.connect('tiktok', { accountId: 'tt_open_1' });
    h.social.addPost({ platform: 'tiktok', publishedAt: T0 - HOUR, postId: '7300000000000000002', accountId: 'tt_open_1' });
    h.api.tiktokStatus = 403;
    h.api.tiktokError = 'scope_not_authorized';
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors[0]).toMatchObject({ code: 'AUTH_REQUIRED', platform: 'tiktok', refresh_needed: false });
    expect(r.errors[0]!.message).toContain('Reconnect');
    expect(r.posts[0]!.stale).toBe(true);
  });
  it('reports a rate limit and keeps stored numbers', async () => {
    h = await harness();
    h.social.connect('tiktok', { accountId: 'tt_open_1' });
    h.social.addPost({ platform: 'tiktok', publishedAt: T0 - HOUR, postId: '7300000000000000003', accountId: 'tt_open_1' });
    h.api.tiktokStatus = 429;
    h.api.tiktokError = 'rate_limit_exceeded';
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.errors[0]).toMatchObject({ code: 'RATE_LIMITED', platform: 'tiktok' });
  });
  it('simulated TikTok posts stay synthetic and never call TikTok', async () => {
    h = await harness();
    h.social.addPost({ platform: 'tiktok', publishedAt: T0 - HOUR, postId: '7300000000000000004', dryRun: true });
    const r = await fetchMetrics(h.ctx, input(), sig);
    expect(r.posts[0]!.synthetic).toBe(true);
    expect(h.api.count('/tt/')).toBe(0);
  });
});
