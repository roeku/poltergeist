/** TikTok (Req 29.2): sign-in, the settings the person chooses, Direct Post and inbox uploads, failures and retries. */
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
import { DryRunPublisher } from '../src/platforms/dryrun.ts';
import { TikTokPublisher, chunkPlan, creatorInfoFor, parseEnvelope } from '../src/platforms/tiktok.ts';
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
  fake.ttFinal = { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [7300000000000001] };
});

function setup(env: Record<string, string> = {}) {
  const dir = tmpDir();
  const db = openAndMigrate(':memory:', MIGRATIONS);
  const e = {
    POLTERGEIST_SECRET_KEY: SECRET, POLTERGEIST_APPROVAL_KEY: APPROVAL_KEY, POLTERGEIST_OUTPUT_DIR: dir,
    TIKTOK_CLIENT_KEY: 'mainkey0000000001', TIKTOK_CLIENT_SECRET: 'main-secret',
    TIKTOK_SANDBOX_CLIENT_KEY: 'sbxkey0000000001', TIKTOK_SANDBOX_CLIENT_SECRET: 'sandbox-secret',
    POLTERGEIST_OAUTH_REDIRECT_BASE: 'https://studio.example',
    POLTERGEIST_OAUTH_APPS: '/nonexistent/oauth-apps.json',
    ...env,
  } as NodeJS.ProcessEnv;
  // Real TikTok publisher with fast polling; dry-run for anything that is not connected.
  const ctx: AppContext = buildContext(db, 'studio', e, {
    endpoints: fake.endpoints(),
    selectPublisher: (p, ext) => (p === 'tiktok' && ext !== undefined && listAccounts(ctx, 'tiktok').some((a) => a.externalId === ext) ? new TikTokPublisher(ctx, { pollMs: 1, pollTimeoutMs: 2000 }) : new DryRunPublisher(p, 0)),
  });
  return { ctx, dir };
}
async function connect(ctx: AppContext) {
  const { authorizeUrl } = authBegin(ctx, 'tiktok');
  const state = new URL(authorizeUrl).searchParams.get('state')!;
  return authComplete(ctx, { state, code: 'the-code' });
}
async function draft(ctx: AppContext, dir: string, accountId = 'tt_open_1', size = 4096): Promise<DraftRow> {
  const clip = join(dir, `clip-${randomBytes(3).toString('hex')}.mp4`);
  writeFileSync(clip, randomBytes(size));
  return insertDraft(ctx.db, { clip_id: 'c', clip_path: clip, clip_sha256: await sha256File(clip), platform: 'tiktok', account_id: accountId, caption: 'It lives.', hashtags: ['spooky', 'fyp'], title: null, privacy: 'private' }, ctx.limits, 'agent', ctx.now());
}
const approve = (ctx: AppContext, d: DraftRow) => approveWithToken(ctx.db, APPROVAL_KEY, mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash }).token, ctx.now());
async function approved(ctx: AppContext, dir: string, options: Record<string, unknown> = { privacy_level: 'SELF_ONLY' }) {
  const d = editDraft(ctx.db, (await draft(ctx, dir)).id, { options }, ctx.limits, 'user', ctx.now());
  approve(ctx, d);
  return requireDraft(ctx.db, d.id);
}
const bodyOf = (path: string) => JSON.parse(fake.requests.find((r) => r.url === path)!.body.toString()) as Record<string, Record<string, unknown>>;

describe('TikTok sign-in', () => {
  it('uses the sandbox app with client_key, comma scopes and the registered callback, without PKCE', () => {
    const { ctx } = setup();
    const q = new URL(authBegin(ctx, 'tiktok').authorizeUrl).searchParams;
    expect(q.get('client_key')).toBe('sbxkey0000000001');
    expect(q.get('client_id')).toBeNull();
    expect(q.get('scope')).toBe('user.info.basic,video.upload,video.publish,video.list');
    expect(q.get('redirect_uri')).toBe('https://studio.example/auth/callback/tiktok');
    expect(q.get('code_challenge')).toBeNull();
    const main = setup({ POLTERGEIST_TIKTOK_ENV: 'production' });
    expect(new URL(authBegin(main.ctx, 'tiktok').authorizeUrl).searchParams.get('client_key')).toBe('mainkey0000000001');
  });

  it('exchanges the code with client_key and secret, and names the account', async () => {
    const { ctx } = setup();
    const r = await connect(ctx);
    expect(r).toMatchObject({ platform: 'tiktok', handle: 'Ghost Tok' });
    const p = new URLSearchParams(fake.requests.find((x) => x.url === '/tt/v2/oauth/token/')!.body.toString());
    expect(p.get('client_key')).toBe('sbxkey0000000001');
    expect(p.get('client_secret')).toBe('sandbox-secret');
    expect(p.get('code_verifier')).toBeNull();
    expect(listAccounts(ctx, 'tiktok')).toMatchObject([{ externalId: 'tt_open_1', handle: 'Ghost Tok', state: 'connected' }]);
  });

  it('treats an error answered with HTTP 200 as a failed sign-in', async () => {
    const { ctx } = setup();
    fake.override = (r) => (r.url === '/tt/v2/oauth/token/' ? { status: 200, body: { error: 'invalid_grant', error_description: 'bad code' } } : undefined);
    expect(await code(connect(ctx))).toBe('AUTH_REQUIRED');
    expect(listAccounts(ctx, 'tiktok')).toEqual([]);
  });

  it('revokes the access token with the app keys on disconnect', async () => {
    const { ctx } = setup();
    const { accountId } = await connect(ctx);
    expect(await disconnect(ctx, accountId)).toEqual({ revoked: true, platform: 'tiktok' });
    const p = new URLSearchParams(fake.requests.find((x) => x.url === '/tt/v2/oauth/revoke/')!.body.toString());
    expect(p.get('token')).toBe('act.1');
    expect(p.get('client_key')).toBe('sbxkey0000000001');
  });
});

describe('TikTok settings on the draft', () => {
  it('start with nothing chosen, block approval until privacy is picked, and are part of what is approved', async () => {
    const { ctx, dir } = setup();
    const d = await draft(ctx, dir);
    expect(d.options).toMatchObject({ mode: 'direct', privacy_level: null, allow_comment: false, allow_duet: false, allow_stitch: false });
    expect(() => approve(ctx, d)).toThrow(/Choose who can see/);
    const e = editDraft(ctx.db, d.id, { options: { privacy_level: 'MUTUAL_FOLLOW_FRIENDS', allow_comment: true } }, ctx.limits, 'user', ctx.now());
    expect(e.content_hash).not.toBe(d.content_hash);
    expect(approve(ctx, e).state).toBe('APPROVED');
    const changed = editDraft(ctx.db, d.id, { options: { allow_comment: false } }, ctx.limits, 'user', ctx.now());
    expect(changed.state).toBe('PENDING_APPROVAL');
  });

  it('refuse private branded content, unknown values, and settings on other platforms', async () => {
    const { ctx, dir } = setup();
    const d = await draft(ctx, dir);
    expect(() => editDraft(ctx.db, d.id, { options: { privacy_level: 'SELF_ONLY', brand_content: true } }, ctx.limits, 'user')).toThrow(/Branded content cannot be private/);
    expect(() => editDraft(ctx.db, d.id, { options: { privacy_level: 'EVERYONE' } }, ctx.limits, 'user')).toThrow(/not valid/);
    expect(() => editDraft(ctx.db, d.id, { options: { surprise: true } }, ctx.limits, 'user')).toThrow(/not valid/);
    const clip = join(dir, 'y.mp4');
    writeFileSync(clip, 'y');
    const y = insertDraft(ctx.db, { clip_id: 'c', clip_path: clip, clip_sha256: await sha256File(clip), platform: 'youtube', account_id: 'simulation', caption: 'c', hashtags: [], title: 't', privacy: 'private' }, ctx.limits, 'agent');
    expect(() => editDraft(ctx.db, y.id, { options: { privacy_level: 'SELF_ONLY' } }, ctx.limits, 'user')).toThrow(/Only TikTok/);
  });

  it('inbox mode needs no privacy choice', async () => {
    const { ctx, dir } = setup();
    const d = editDraft(ctx.db, (await draft(ctx, dir)).id, { options: { mode: 'inbox' } }, ctx.limits, 'user');
    expect(approve(ctx, d).state).toBe('APPROVED');
  });

  it('creator info comes from TikTok for a connected account, and is simulated without one', async () => {
    const { ctx, dir } = setup();
    const sim = await creatorInfoFor(ctx, await draft(ctx, dir, 'simulation'), tool.signal);
    expect(sim).toMatchObject({ simulated: true, privacyOptions: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'SELF_ONLY'] });
    expect(fake.requests).toEqual([]);
    await connect(ctx);
    const live = await creatorInfoFor(ctx, await draft(ctx, dir), tool.signal);
    expect(live).toMatchObject({ simulated: false, nickname: 'Ghost Tok', username: 'ghosttok', duetDisabled: true, maxDurationS: 300 });
  });
});

describe('TikTok publishing', () => {
  it('posts directly with the chosen settings, uploads the file, and links the post', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, { privacy_level: 'PUBLIC_TO_EVERYONE', allow_comment: true, allow_duet: true, is_aigc: true });
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post).toMatchObject({ platformPostId: '7300000000000001', url: 'https://www.tiktok.com/@ghosttok/video/7300000000000001', dryRun: false });
    const init = bodyOf('/tt/v2/post/publish/video/init/');
    expect(init.post_info).toEqual({
      title: 'It lives.\n\n#spooky #fyp', privacy_level: 'PUBLIC_TO_EVERYONE',
      disable_comment: false, disable_duet: true /* the creator turned duets off */, disable_stitch: true,
      brand_content_toggle: false, brand_organic_toggle: false, is_aigc: true,
    });
    expect(init.source_info).toEqual({ source: 'FILE_UPLOAD', video_size: 4096, chunk_size: 4096, total_chunk_count: 1 });
    expect(fake.ttReceived).toBe(4096);
    const put = fake.requests.find((x) => x.method === 'PUT')!;
    expect(put.headers['content-range']).toBe('bytes 0-4095/4096');
    expect(put.headers.authorization).toBeUndefined();
    const cp = ctx.db.prepare('SELECT checkpoint FROM publish_attempts WHERE draft_id=?').get(d.id) as { checkpoint: string };
    expect(cp.checkpoint).not.toContain('upload_token');
    expect(requireDraft(ctx.db, d.id).state).toBe('PUBLISHED');
  });

  it('sends to the inbox without a caption or settings', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, { mode: 'inbox' });
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post).toMatchObject({ platformPostId: 'v_pub_file~1', url: 'https://www.tiktok.com/@ghosttok' });
    expect(bodyOf('/tt/v2/post/publish/inbox/video/init/')).toEqual({ source_info: { source: 'FILE_UPLOAD', video_size: 4096, chunk_size: 4096, total_chunk_count: 1 } });
    expect(fake.count('/tt/v2/post/publish/video/init/')).toBe(0);
  });

  it('refuses a privacy level the account no longer offers, before uploading anything', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir, { privacy_level: 'FOLLOWER_OF_CREATOR' });
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('INVALID_INPUT');
    expect(fake.count('/tt/v2/post/publish/video/init/')).toBe(0);
  });

  it('maps the daily API cap to RATE_LIMITED and an expired token to AUTH_REQUIRED', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir);
    fake.override = (r) => (r.url === '/tt/v2/post/publish/video/init/' ? { status: 403, body: { error: { code: 'spam_risk_too_many_posts', message: 'x' } } } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('RATE_LIMITED');
    fake.override = (r) => (r.url === '/tt/v2/post/publish/creator_info/query/' ? { status: 401, body: { error: { code: 'access_token_invalid' } } } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('AUTH_REQUIRED');
  });

  it('after the upload reached TikTok, a retry only asks for the status and never uploads twice', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir);
    fake.override = (r) => (r.url === '/tt/v2/post/publish/status/fetch/' ? { status: 503, body: { error: { code: 'internal_error' } } } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    fake.override = () => undefined;
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post.url).toBe('https://www.tiktok.com/@ghosttok/video/7300000000000001');
    expect(fake.count('/tt/v2/post/publish/video/init/')).toBe(1);
    expect(fake.requests.filter((x) => x.method === 'PUT')).toHaveLength(1);
  });

  it('a post TikTok failed is uploaded again on retry', async () => {
    const { ctx, dir } = setup();
    await connect(ctx);
    const d = await approved(ctx, dir);
    fake.ttFinal = { status: 'FAILED', fail_reason: 'internal' };
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    fake.ttFinal = { status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [] };
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post.url).toBe('https://www.tiktok.com/@ghosttok');
    expect(fake.count('/tt/v2/post/publish/video/init/')).toBe(2);
  });
});

describe('TikTok helpers', () => {
  it('plan chunks by the media transfer rules', () => {
    const MB = 1024 * 1024;
    expect(chunkPlan(4 * MB)).toEqual({ chunkSize: 4 * MB, count: 1 });
    expect(chunkPlan(64 * MB)).toEqual({ chunkSize: 64 * MB, count: 1 });
    expect(chunkPlan(70 * MB)).toEqual({ chunkSize: 32 * MB, count: 2 }); // the last chunk takes the 6 MB remainder
    expect(chunkPlan(1000 * MB).count).toBe(31);
  });
  it('keep int64 post ids exact', () => {
    const e = parseEnvelope('{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7412345678901234567, 7412345678901234568]},"error":{"code":"ok","log_id":"2024101122484421234567890"}}');
    expect(e.data?.publicaly_available_post_id).toEqual(['7412345678901234567', '7412345678901234568']);
    expect(e.error).toEqual({ code: 'ok', log_id: '2024101122484421234567890' });
  });
});
