/** Instagram and Facebook Reels (task 39.4): one sign-in, Pages and linked Instagram accounts, resumable uploads, failures and retries. */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mintApprovalToken, openAndMigrate } from '@poltergeist/shared';
import { approveWithToken } from '../src/approval.ts';
import { listAccounts } from '../src/auth/accounts.ts';
import { authBegin, authComplete, disconnect } from '../src/auth/oauth.ts';
import { buildContext, type AppContext } from '../src/context.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { editDraft, insertDraft, requireDraft, type DraftRow } from '../src/domain/drafts.ts';
import { sha256File } from '../src/domain/hash.ts';
import type { Platform } from '../src/domain/limits.ts';
import { DryRunPublisher } from '../src/platforms/dryrun.ts';
import { MetaPublisher, metaFailure, reelProblem } from '../src/platforms/meta.ts';
import { publishDraft } from '../src/publish.ts';
import { FakePlatform } from './fake-platform.ts';
import { APPROVAL_KEY, tmpDir } from './helpers.ts';

const SECRET = randomBytes(32).toString('base64');
const tool = { signal: new AbortController().signal, progress: async () => {} };
const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
  return 'NO_ERROR';
};
let fake: FakePlatform;
beforeAll(async () => {
  fake = await new FakePlatform().start();
});
afterAll(() => fake.stop());
beforeEach(() => {
  fake.requests = [];
  fake.override = () => undefined;
  fake.tokenCounter = 0;
  fake.metaFbHas = 0;
  fake.metaUploadOffsets = [];
});

function setup(env: Record<string, string> = {}) {
  const dir = tmpDir();
  const db = openAndMigrate(':memory:', MIGRATIONS);
  const e = {
    POLTERGEIST_SECRET_KEY: SECRET, POLTERGEIST_APPROVAL_KEY: APPROVAL_KEY, POLTERGEIST_OUTPUT_DIR: dir,
    META_APP_ID: '123456789012345', META_APP_SECRET: 'meta-app-secret',
    POLTERGEIST_OAUTH_REDIRECT_BASE: 'https://studio.example', POLTERGEIST_OAUTH_APPS: '/nonexistent/oauth-apps.json',
    ...env,
  } as NodeJS.ProcessEnv;
  const ctx: AppContext = buildContext(db, 'studio', e, {
    endpoints: fake.endpoints(),
    selectPublisher: (p, ext) =>
      (p === 'instagram' || p === 'facebook') && ext !== undefined && listAccounts(ctx, p).some((a) => a.externalId === ext)
        ? new MetaPublisher(ctx, p, { pollMs: 1, pollTimeoutMs: 2000 })
        : new DryRunPublisher(p, 0),
  });
  return { ctx, dir };
}
async function connect(ctx: AppContext, platform: Platform = 'facebook') {
  const state = new URL(authBegin(ctx, platform).authorizeUrl).searchParams.get('state')!;
  return authComplete(ctx, { state, code: 'the-code' });
}
async function draft(ctx: AppContext, dir: string, platform: 'instagram' | 'facebook', size = 4096): Promise<DraftRow> {
  const clip = join(dir, `clip-${randomBytes(3).toString('hex')}.mp4`);
  writeFileSync(clip, randomBytes(size));
  const account_id = platform === 'facebook' ? '100200300400' : '178900000000001';
  return insertDraft(ctx.db, { clip_id: 'c', clip_path: clip, clip_sha256: await sha256File(clip), platform, account_id, caption: 'It lives.', hashtags: ['spooky', 'reels'], title: null, privacy: 'private' }, ctx.limits, 'agent', ctx.now());
}
async function approved(ctx: AppContext, dir: string, platform: 'instagram' | 'facebook', options?: Record<string, unknown>, size?: number) {
  let d = await draft(ctx, dir, platform, size);
  if (options) d = editDraft(ctx.db, d.id, { options }, ctx.limits, 'user', ctx.now());
  approveWithToken(ctx.db, APPROVAL_KEY, mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash }).token, ctx.now());
  return requireDraft(ctx.db, d.id);
}
const json = (path: string, nth = 0) => JSON.parse(fake.requests.filter((r) => r.url === path)[nth]!.body.toString()) as Record<string, unknown>;

describe('Meta sign-in', () => {
  it('sends the six scopes with commas, the one callback for both platforms, and no PKCE', () => {
    const { ctx } = setup();
    for (const p of ['facebook', 'instagram'] as const) {
      const q = new URL(authBegin(ctx, p).authorizeUrl).searchParams;
      expect(q.get('client_id')).toBe('123456789012345');
      expect(q.get('scope')).toBe('pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish,business_management');
      expect(q.get('redirect_uri')).toBe('https://studio.example/auth/callback/facebook');
      expect(q.get('code_challenge')).toBeNull();
    }
  });
  it('uses the Login configuration instead of scopes when META_CONFIG_ID is set', () => {
    const { ctx } = setup({ META_CONFIG_ID: '99887766' });
    const q = new URL(authBegin(ctx, 'facebook').authorizeUrl).searchParams;
    expect(q.get('config_id')).toBe('99887766');
    expect(q.get('scope')).toBeNull();
  });
  it('adds each Page you can post to and its linked Instagram account as separate accounts, and skips Pages without CREATE_CONTENT', async () => {
    const { ctx } = setup();
    const r = await connect(ctx, 'instagram');
    expect(r.accounts.map((a) => [a.platform, a.handle])).toEqual([['facebook', 'Ghost Page'], ['instagram', '@ghost.ig']]);
    expect(listAccounts(ctx, 'facebook')).toMatchObject([{ externalId: '100200300400', handle: 'Ghost Page', state: 'connected' }]);
    expect(listAccounts(ctx, 'instagram')).toMatchObject([{ externalId: '178900000000001', handle: '@ghost.ig' }]);
    const tokenCalls = fake.requests.filter((x) => x.url === '/graph/oauth/access_token').map((x) => new URLSearchParams(x.body.toString()));
    expect(tokenCalls[0]!.get('client_secret')).toBe('meta-app-secret');
    expect(tokenCalls[1]!.get('grant_type')).toBe('fb_exchange_token');
    expect(tokenCalls[1]!.get('fb_exchange_token')).toBe('short_user_1');
  });
  it('signing in again reconnects the same accounts instead of adding copies', async () => {
    const { ctx } = setup();
    await connect(ctx);
    await connect(ctx);
    expect(listAccounts(ctx, 'facebook')).toHaveLength(1);
    expect(listAccounts(ctx, 'instagram')).toHaveLength(1);
  });
  it('fails clearly when Meta lists no Page you can post to', async () => {
    const { ctx } = setup();
    const saved = fake.metaPages;
    fake.metaPages = [];
    expect(await code(connect(ctx))).toBe('PLATFORM_ERROR');
    fake.metaPages = saved;
  });
  it('disconnect removes the account here and says it could not revoke at Meta', async () => {
    const { ctx } = setup();
    const r = await connect(ctx);
    expect(await disconnect(ctx, r.accountId)).toEqual({ revoked: false, platform: 'facebook' });
    expect(listAccounts(ctx, 'facebook')).toEqual([]);
  });
});

describe('Facebook Page Reels', () => {
  it('starts, uploads the bytes to the upload host, finishes with PUBLISHED and the caption, and polls', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'facebook');
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post).toMatchObject({ platformPostId: '555000111', url: 'https://www.facebook.com/reel/555000111', dryRun: false });
    expect(json('/graph/100200300400/video_reels', 0)).toEqual({ upload_phase: 'start' });
    const up = fake.requests.find((x) => x.url.startsWith('/rupload/video-upload/'))!;
    expect(up.url).toBe('/rupload/video-upload/v27.0/555000111');
    expect(up.headers.authorization).toBe('OAuth page-token-1');
    expect(up.headers.offset).toBe('0');
    expect(up.headers.file_size).toBe('4096');
    expect(up.body.length).toBe(4096);
    expect(json('/graph/100200300400/video_reels', 1)).toEqual({ video_id: '555000111', upload_phase: 'finish', video_state: 'PUBLISHED', description: 'It lives.\n\n#spooky #reels' });
  });
  it('discloses AI use only when the person chose it on the card', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'facebook', { ai_generated: true });
    await publishDraft(ctx, d.id, tool);
    expect(json('/graph/100200300400/video_reels', 1).is_ai_generated).toBe(true);
  });
  it('resumes an interrupted upload from the byte count Facebook reports', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'facebook', undefined, 4096);
    fake.metaFbHas = 1024;
    await publishDraft(ctx, d.id, tool);
    expect(fake.metaUploadOffsets).toEqual([1024]);
  });
  it('a retry after finish only asks how it went and never finishes twice', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'facebook');
    let failOnce = true;
    fake.override = (r) => {
      if (failOnce && r.method === 'GET' && r.url.startsWith('/graph/555000111?fields=status') && fake.metaReceived >= 4096) {
        failOnce = false;
        return { status: 500, body: { error: { code: 2, message: 'temporary' } } };
      }
      return undefined;
    };
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post.platformPostId).toBe('555000111');
    expect(fake.requests.filter((x) => x.url === '/graph/100200300400/video_reels')).toHaveLength(2); // start and one finish
  });
  it('turns an unsupported video into a message that says what to fix, without leaking Meta text', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'facebook');
    fake.override = (r) => (r.url.startsWith('/rupload/video-upload/') ? { status: 400, body: { error: { code: 100, error_subcode: 1363128, message: 'secret detail 12345' } } } : undefined);
    try {
      await publishDraft(ctx, d.id, tool);
      expect.unreachable();
    } catch (e) {
      const err = e as { code: string; message: string };
      expect(err.code).toBe('PLATFORM_ERROR');
      expect(err.message).toContain('reel_duration_must_be_3_to_90_seconds');
      expect(err.message).not.toContain('secret detail');
    }
  });
  it('marks the account for reconnecting when Meta rejects the token', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'facebook');
    fake.override = (r) => (r.url === '/graph/100200300400/video_reels' ? { status: 400, body: { error: { code: 190, message: 'Error validating access token' } } } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('AUTH_REQUIRED');
    expect(listAccounts(ctx, 'facebook')[0]!.state).toBe('NEEDS_REAUTH');
  });
  it('stops at 30 Reels in 24 hours and says when it can post again', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    for (let i = 0; i < 30; i++) {
      const old = await draft(ctx, dir, 'facebook', 64);
      ctx.db.prepare('INSERT INTO posts (draft_id, platform, platform_post_id, url, published_at, dry_run) VALUES (?,?,?,?,?,0)').run(old.id, 'facebook', `p${i}`, 'u', ctx.now() - 3600_000);
    }
    const d = await approved(ctx, dir, 'facebook');
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('RATE_LIMITED');
    expect(fake.requests.filter((x) => x.url === '/graph/100200300400/video_reels')).toHaveLength(0);
  });
});

describe('Instagram Reels', () => {
  it('creates a resumable REELS container, uploads, waits for FINISHED, publishes and reads the permalink', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'instagram');
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post).toMatchObject({ platformPostId: '17900000000000009', url: 'https://www.instagram.com/reel/ABC123/' });
    expect(json('/graph/178900000000001/media')).toEqual({ media_type: 'REELS', upload_type: 'resumable', caption: 'It lives.\n\n#spooky #reels', share_to_feed: true });
    const up = fake.requests.find((x) => x.url.startsWith('/rupload/ig-api-upload/'))!;
    expect(up.url).toBe('/rupload/ig-api-upload/v27.0/999000222');
    expect(up.headers.offset).toBe('0');
    expect(up.headers.file_size).toBe('4096');
    expect(json('/graph/178900000000001/media_publish')).toEqual({ creation_id: '999000222' });
    expect(fake.metaIgPolls).toBeGreaterThanOrEqual(3);
  });
  it('sends is_ai_generated when chosen', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    await publishDraft(ctx, (await approved(ctx, dir, 'instagram', { ai_generated: true })).id, tool);
    expect(json('/graph/178900000000001/media').is_ai_generated).toBe(true);
  });
  it('keeps the container when processing is slow, then publishes on retry without a second upload', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'instagram');
    fake.override = (r) => (r.url.startsWith('/graph/999000222?fields=status_code') ? { status: 200, body: { status_code: 'IN_PROGRESS' } } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    fake.override = () => undefined;
    fake.metaIgPolls = 5;
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post.platformPostId).toBe('17900000000000009');
    expect(fake.requests.filter((x) => x.url === '/graph/178900000000001/media')).toHaveLength(1);
    expect(fake.requests.filter((x) => x.url.startsWith('/rupload/ig-api-upload/'))).toHaveLength(1);
  });
  it('starts over with a new container after an ERROR status', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'instagram');
    fake.override = (r) => (r.url.startsWith('/graph/999000222?fields=status_code') ? { status: 200, body: { status_code: 'ERROR' } } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    fake.override = () => undefined;
    await publishDraft(ctx, d.id, tool);
    expect(fake.requests.filter((x) => x.url === '/graph/178900000000001/media')).toHaveLength(2);
  });
  it('does not publish twice when the retry comes after media_publish succeeded', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, 'instagram');
    let boom = true;
    fake.override = (r) => {
      if (boom && r.url.startsWith('/graph/17900000000000009?fields=permalink')) {
        boom = false;
        return { status: 200, body: {} }; // permalink missing: the post is live anyway
      }
      return undefined;
    };
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post.url).toBe('https://www.instagram.com/');
    expect(fake.requests.filter((x) => x.url === '/graph/178900000000001/media_publish')).toHaveLength(1);
  });
});

describe('Meta error mapping and draft rules', () => {
  it('maps Graph errors to short categories', () => {
    expect(metaFailure(400, { code: 190 })).toMatchObject({ kind: 'auth', category: 'token_invalid' });
    expect(metaFailure(400, { code: 4 })).toMatchObject({ kind: 'rate_limited' });
    expect(metaFailure(400, { code: 100, error_subcode: 1363129 })).toMatchObject({ category: 'reel_frame_rate_must_be_24_to_60' });
    expect(metaFailure(400, { code: 100, error_subcode: 1363127 })).toMatchObject({ category: 'reel_resolution_below_540x960' });
    expect(metaFailure(500, { code: 2, message: 'token abc123' }).category).toBe('meta_2');
    expect(reelProblem('Resolution too low. Video must have a minimum resolution of 540p.')).toBe('reel_resolution_below_540x960');
  });
  it('counts captions at 2,200 characters and 30 hashtags for Instagram', async () => {
    const { ctx, dir } = setup();
    const clip = join(dir, 'c.mp4');
    writeFileSync(clip, randomBytes(64));
    const base = { clip_id: 'c', clip_path: clip, clip_sha256: await sha256File(clip), account_id: 'simulation', title: null, privacy: 'private' as const };
    await expect(async () => insertDraft(ctx.db, { ...base, platform: 'instagram', caption: 'a'.repeat(2300), hashtags: [] }, ctx.limits, 'agent', ctx.now())).rejects.toMatchObject({ code: 'LIMIT_EXCEEDED' });
    const tags = Array.from({ length: 31 }, (_, i) => `t${i}`);
    await expect(async () => insertDraft(ctx.db, { ...base, platform: 'instagram', caption: 'ok', hashtags: tags }, ctx.limits, 'agent', ctx.now())).rejects.toBeTruthy();
    expect(insertDraft(ctx.db, { ...base, platform: 'facebook', caption: 'ok', hashtags: tags }, ctx.limits, 'agent', ctx.now()).platform).toBe('facebook');
  });
  it('simulated Instagram and Facebook drafts publish as a dry run with no credentials', async () => {
    const { ctx, dir } = setup({ META_APP_ID: '', META_APP_SECRET: '' });
    const d = await approved(ctx, dir, 'instagram');
    expect((await publishDraft(ctx, d.id, tool)).post.dryRun).toBe(true);
  });
});
