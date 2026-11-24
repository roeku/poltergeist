import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openAndMigrate } from '@poltergeist/shared';
import { approveWithToken } from '../src/approval.ts';
import { authBegin, authComplete, connectionRefresh, disconnect } from '../src/auth/oauth.ts';
import { getAccessToken } from '../src/auth/tokens.ts';
import { buildContext, type AppContext } from '../src/context.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { insertDraft, requireDraft } from '../src/domain/drafts.ts';
import { sha256File } from '../src/domain/hash.ts';
import type { Platform } from '../src/domain/limits.ts';
import { publishDraft } from '../src/publish.ts';
import { appSource, providerOf, saveApp, setSimulate, storedApp } from '../src/auth/setup.ts';
import { redirectUri } from '../src/auth/oauth.ts';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { FakePlatform } from './fake-platform.ts';
import { APPROVAL_KEY, tmpDir } from './helpers.ts';
import { mintApprovalToken } from '@poltergeist/shared';
import { join } from 'node:path';

import { listAccounts } from '../src/auth/accounts.ts';
import { chooseAccount } from '../src/tools/agent.ts';
/** The id of the platform's (first) connected account. */
const acct = (c: Parameters<typeof listAccounts>[0], platform: 'x' | 'youtube'): string => {
  const a = listAccounts(c, platform)[0];
  if (!a) throw new Error(`no ${platform} account`);
  return a.id;
};
const SECRET = randomBytes(32).toString('base64');
const tool = { signal: new AbortController().signal, progress: async () => {} };
const code = async (p: Promise<unknown> | (() => unknown)) => {
  try {
    await (typeof p === 'function' ? p() : p);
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
  fake.xStatusPolls = 0;
  fake.xAppended = 0;
  fake.tokenCounter = 0;
});

function setup(opts: { now?: () => number; env?: Record<string, string> } = {}) {
  const dir = tmpDir();
  const db = openAndMigrate(':memory:', MIGRATIONS);
  const env = {
    POLTERGEIST_SECRET_KEY: SECRET, POLTERGEIST_APPROVAL_KEY: APPROVAL_KEY, POLTERGEIST_OUTPUT_DIR: dir,
    X_CLIENT_ID: 'xid', X_CLIENT_SECRET: 'xsecret', GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsecret',
    POLTERGEIST_X_LIVE: '1', // these tests exercise the dormant X publisher; the default is off
    POLTERGEIST_OAUTH_APPS: '/nonexistent/oauth-apps.json',
    ...opts.env,
  } as NodeJS.ProcessEnv;
  const ctx = buildContext(db, 'studio', env, { endpoints: fake.endpoints(), now: opts.now });
  return { ctx, dir };
}

async function connect(ctx: AppContext, platform: Platform) {
  const { authorizeUrl } = authBegin(ctx, platform);
  const state = new URL(authorizeUrl).searchParams.get('state')!;
  return { state, authorizeUrl, result: await authComplete(ctx, { state, code: 'the-code' }) };
}

async function approvedDraft(ctx: AppContext, dir: string, platform: Platform, size = 4096) {
  const clip = join(dir, 'clip.mp4');
  writeFileSync(clip, randomBytes(size));
  const d = insertDraft(ctx.db, { clip_id: 'c', clip_path: clip, clip_sha256: await sha256File(clip), platform, account_id: platform === 'x' ? '42' : 'UCghost',
    caption: 'It lives.', hashtags: ['spooky'], title: platform === 'youtube' ? 'It lives' : null, privacy: 'private' }, ctx.limits, 'agent', ctx.now());
  approveWithToken(ctx.db, APPROVAL_KEY, mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash }).token, ctx.now());
  return requireDraft(ctx.db, d.id);
}

describe('OAuth flow', () => {
  it('builds a PKCE authorization URL and stores the verifier encrypted', () => {
    const { ctx } = setup();
    const { authorizeUrl } = authBegin(ctx, 'x');
    const q = new URL(authorizeUrl).searchParams;
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('scope')).toBe('tweet.read tweet.write users.read media.write offline.access');
    expect(q.get('redirect_uri')).toBe('http://127.0.0.1:3000/auth/callback/x');
    expect(q.get('state')!.length).toBeGreaterThanOrEqual(40);
    const row = ctx.db.prepare('SELECT state, verifier_enc FROM oauth_pending').get() as { state: string; verifier_enc: Buffer };
    expect(row.state).not.toBe(q.get('state')); // only a hash is stored
    expect(row.verifier_enc.toString('latin1')).not.toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('requests offline access and consent for Google', () => {
    const { ctx } = setup();
    const q = new URL(authBegin(ctx, 'youtube').authorizeUrl).searchParams;
    expect(q.get('access_type')).toBe('offline');
    expect(q.get('prompt')).toBe('consent');
    expect(q.get('scope')).toContain('youtube.upload');
  });

  it('completes the flow, stores encrypted tokens, and exchanges with the verifier', async () => {
    const { ctx } = setup();
    const { result } = await connect(ctx, 'x');
    expect(result).toMatchObject({ platform: 'x', handle: '@ghost' });
    expect(result.accountId).toMatch(/^acct_[0-9a-f]{16}$/);
    const row = ctx.db.prepare('SELECT * FROM accounts WHERE platform=?').get('x') as Record<string, Buffer | string | number>;
    expect(row.state).toBe('connected');
    expect(Buffer.from(row.access_token_enc as Buffer).includes('at_1')).toBe(false);
    expect(await getAccessToken(ctx, acct(ctx, 'x'))).toBe('at_1');
    const tokenReq = fake.requests.find((r) => r.url === '/2/oauth2/token')!;
    expect(new URLSearchParams(tokenReq.body.toString()).get('code_verifier')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(String(tokenReq.headers.authorization)).toMatch(/^Basic /);
  });

  it('rejects replayed, unknown, and expired state', async () => {
    let now = 1_000_000;
    const { ctx } = setup({ now: () => now });
    const { state } = await connect(ctx, 'x');
    expect(await code(authComplete(ctx, { state, code: 'again' }))).toBe('AUTH_REQUIRED');
    expect(await code(authComplete(ctx, { state: 'x'.repeat(43), code: 'c' }))).toBe('AUTH_REQUIRED');
    const b = authBegin(ctx, 'youtube');
    now += 6 * 60 * 1000;
    expect(await code(authComplete(ctx, { state: new URL(b.authorizeUrl).searchParams.get('state')!, code: 'c' }))).toBe('AUTH_TIMEOUT');
  });

  it('consumes state even when the token exchange fails', async () => {
    const { ctx } = setup();
    const { authorizeUrl } = authBegin(ctx, 'x');
    const state = new URL(authorizeUrl).searchParams.get('state')!;
    fake.override = (r) => (r.url === '/2/oauth2/token' ? { status: 400, body: { error: 'invalid_grant' } } : undefined);
    expect(await code(authComplete(ctx, { state, code: 'bad' }))).toBe('AUTH_REQUIRED');
    fake.override = () => undefined;
    expect(await code(authComplete(ctx, { state, code: 'bad' }))).toBe('AUTH_REQUIRED');
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 0 });
  });

  it('refuses to start without client credentials or a secret key', () => {
    expect(() => authBegin(setup({ env: { X_CLIENT_ID: '' } }).ctx, 'x')).toThrowError(/simulation/);
    const noKey = setup({ env: { POLTERGEIST_SECRET_KEY: '' } }).ctx;
    expect(() => authBegin(noKey, 'x')).toThrowError(/SECRET_KEY/);
  });

  it('refreshes a token that expires within 5 minutes and persists the rotated refresh token', async () => {
    let now = Date.now();
    const { ctx } = setup({ now: () => now });
    await connect(ctx, 'x');
    now += 2 * 60 * 60 * 1000 - 60_000; // 1 minute before expiry
    expect(await getAccessToken(ctx, acct(ctx, 'x'))).toBe('at_2');
    const grants = fake.requests.filter((r) => r.url === '/2/oauth2/token').map((r) => new URLSearchParams(r.body.toString()).get('grant_type'));
    expect(grants).toEqual(['authorization_code', 'refresh_token']);
    const refreshReq = new URLSearchParams(fake.requests.filter((r) => r.url === '/2/oauth2/token')[1]!.body.toString());
    expect(refreshReq.get('refresh_token')).toBe('rt_1');
    expect(await getAccessToken(ctx, acct(ctx, 'x'))).toBe('at_2'); // not expiring anymore: no extra refresh
    expect(fake.count('/2/oauth2/token')).toBe(2);
  });

  it('marks NEEDS_REAUTH and returns AUTH_REQUIRED when refresh fails', async () => {
    let now = Date.now();
    const { ctx } = setup({ now: () => now });
    await connect(ctx, 'x');
    now += 2 * 60 * 60 * 1000;
    fake.override = (r) => (r.url === '/2/oauth2/token' ? { status: 400, body: { error: 'invalid_grant' } } : undefined);
    expect(await code(getAccessToken(ctx, acct(ctx, 'x')))).toBe('AUTH_REQUIRED');
    expect(ctx.db.prepare("SELECT state FROM accounts WHERE platform='x'").get()).toEqual({ state: 'NEEDS_REAUTH' });
    expect(await code(connectionRefresh(ctx, acct(ctx, 'x')))).toBe('AUTH_REQUIRED');
  });

  it('a wrong secret key marks the connection NEEDS_REAUTH instead of crashing', async () => {
    const { ctx } = setup();
    await connect(ctx, 'x');
    ctx.vault = undefined;
    ctx.env = { ...ctx.env, POLTERGEIST_SECRET_KEY: randomBytes(32).toString('base64') };
    expect(await code(getAccessToken(ctx, acct(ctx, 'x')))).toBe('AUTH_REQUIRED');
    expect(ctx.db.prepare("SELECT state FROM accounts WHERE platform='x'").get()).toEqual({ state: 'NEEDS_REAUTH' });
  });

  it('disconnect revokes at the platform and deletes local tokens', async () => {
    const { ctx } = setup();
    await connect(ctx, 'youtube');
    expect(await disconnect(ctx, acct(ctx, 'youtube'))).toEqual({ revoked: true, platform: 'youtube' });
    expect(fake.count('/g/revoke')).toBe(1);
    expect(ctx.db.prepare('SELECT COUNT(*) AS n FROM accounts').get()).toEqual({ n: 0 });
  });

  it('never writes tokens or the code into the audit or any non-connection table', async () => {
    const { ctx } = setup();
    await connect(ctx, 'x');
    const dump = JSON.stringify(ctx.db.prepare('SELECT * FROM oauth_pending').all()) + JSON.stringify(ctx.db.prepare('SELECT * FROM draft_audit').all());
    expect(dump).not.toMatch(/at_1|rt_1|the-code/);
  });
});

describe('several accounts on one platform (Req 29.1)', () => {
  it('adds a second channel beside the first, reconnects the same one in place, and posts with the draft’s own account', async () => {
    const { ctx, dir } = setup();
    fake.youtubeChannel = { id: 'UCghost', title: 'Ghost Channel' };
    const first = (await connect(ctx, 'youtube')).result;
    fake.youtubeChannel = { id: 'UCsecond', title: 'Second Channel' };
    const second = (await connect(ctx, 'youtube')).result;
    expect(second.accountId).not.toBe(first.accountId);
    fake.youtubeChannel = { id: 'UCghost', title: 'Ghost Channel (renamed)' };
    const again = (await connect(ctx, 'youtube')).result;
    expect(again.accountId).toBe(first.accountId);
    expect(listAccounts(ctx, 'youtube').map((a) => a.handle)).toEqual(['Ghost Channel (renamed)', 'Second Channel']);
    // With two accounts, a draft must say which one.
    expect(() => chooseAccount(ctx, 'youtube', undefined)).toThrow(/Several youtube accounts.*Pass account_id/);
    expect(() => chooseAccount(ctx, 'x', second.accountId)).toThrow(/not connected for this platform/);
    expect(chooseAccount(ctx, 'youtube', second.accountId)?.externalId).toBe('UCsecond');
    // Publishing uses the second channel's own token (its sign-in got at_2), not the first one's.
    const clip = join(dir, 'clip2.mp4');
    writeFileSync(clip, randomBytes(4096));
    const d = insertDraft(ctx.db, { clip_id: 'c2', clip_path: clip, clip_sha256: await sha256File(clip), platform: 'youtube', account_id: 'UCsecond', caption: 'Second.', hashtags: [], title: 'Second', privacy: 'private' }, ctx.limits, 'agent', ctx.now());
    approveWithToken(ctx.db, APPROVAL_KEY, mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash }).token, ctx.now());
    fake.requests.length = 0;
    await publishDraft(ctx, d.id, tool);
    const init = fake.requests.find((q) => q.url.startsWith('/upload/youtube/v3/videos'))!;
    expect(String(init.headers.authorization)).toBe('Bearer at_2');
    // Disconnecting one leaves the other.
    await disconnect(ctx, first.accountId);
    expect(listAccounts(ctx, 'youtube').map((a) => a.externalId)).toEqual(['UCsecond']);
    fake.youtubeChannel = { id: 'UCghost', title: 'Ghost Channel' };
  });
});
describe('X publisher', () => {
  it('uploads, waits for processing, and posts with the media id', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'x');
    const d = await approvedDraft(ctx, dir, 'x');
    expect(ctx.selectPublisher('x').dryRun).toBe(false);
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post).toMatchObject({ platformPostId: 'tweet_1', dryRun: false, url: 'https://x.com/ghost/status/tweet_1' });
    const post = fake.requests.find((q) => q.url === '/2/tweets')!;
    expect(String(post.headers.authorization)).toBe('Bearer at_1');
    expect(JSON.parse(post.body.toString())).toEqual({ text: 'It lives.\n\n#spooky', media: { media_ids: ['media_1'] } });
    expect(fake.xAppended).toBe(1);
    expect(fake.xStatusPolls).toBe(2);
    expect(requireDraft(ctx.db, d.id).state).toBe('PUBLISHED');
  });

  it('splits large files into chunks of at most 5 MB', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'x');
    const d = await approvedDraft(ctx, dir, 'x', 11 * 1024 * 1024);
    await publishDraft(ctx, d.id, tool);
    expect(fake.xAppended).toBe(3);
  });

  it('maps 429 to RATE_LIMITED with retry_after and keeps the draft APPROVED', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'x');
    const d = await approvedDraft(ctx, dir, 'x');
    fake.override = (r) => (r.url === '/2/tweets' ? { status: 429, headers: { 'retry-after': '42' }, body: {} } : undefined);
    try {
      await publishDraft(ctx, d.id, tool);
      expect.unreachable();
    } catch (e) {
      expect((e as { code: string }).code).toBe('RATE_LIMITED');
      expect((e as { details: { retry_after_s: number } }).details.retry_after_s).toBe(42);
    }
    expect(requireDraft(ctx.db, d.id).state).toBe('APPROVED');
  });

  it('retry reuses the uploaded media instead of uploading again', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'x');
    const d = await approvedDraft(ctx, dir, 'x');
    let fail = true;
    fake.override = (r) => (r.url === '/2/tweets' && fail ? { status: 500, body: {} } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    fail = false;
    await publishDraft(ctx, d.id, tool);
    expect(fake.count('/2/media/upload/initialize')).toBe(1);
    expect(fake.count('/2/tweets')).toBe(2);
  });

  it('maps a platform 401 to AUTH_REQUIRED and a credits error to PLATFORM_ERROR', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'x');
    const d = await approvedDraft(ctx, dir, 'x');
    fake.override = (r) => (r.url === '/2/tweets' ? { status: 401, body: {} } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('AUTH_REQUIRED');
    fake.override = (r) => (r.url === '/2/tweets' ? { status: 403, body: { detail: 'no credits remaining' } } : undefined);
    try {
      await publishDraft(ctx, d.id, tool);
    } catch (e) {
      expect((e as { details: { category: string } }).details.category).toBe('credits_exhausted');
    }
  });

  it('does not use a live publisher while the account is not connected (simulation)', async () => {
    const { ctx } = setup();
    expect(ctx.selectPublisher('x').dryRun).toBe(true);
    expect(fake.requests).toHaveLength(0);
  });

  it('demo mode forces simulation even with a connected account', async () => {
    const { ctx } = setup({ env: { POLTERGEIST_DEMO: '1' } });
    await connect(ctx, 'x');
    expect(ctx.selectPublisher('x').dryRun).toBe(true);
  });
});

describe('YouTube publisher', () => {
  it('starts a resumable session with explicit private status and #Shorts, then uploads', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'youtube');
    const d = await approvedDraft(ctx, dir, 'youtube');
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post).toMatchObject({ platformPostId: 'vid_1', url: 'https://www.youtube.com/shorts/vid_1', dryRun: false });
    const init = fake.requests.find((q) => q.url.startsWith('/upload/youtube/v3/videos'))!;
    const meta = JSON.parse(init.body.toString());
    expect(meta.status).toMatchObject({ privacyStatus: 'private', selfDeclaredMadeForKids: false, paidProductPlacementDetails: { hasPaidProductPlacement: false } });
    expect(meta.snippet.title).toBe('It lives');
    expect(meta.snippet.description).toContain('#Shorts');
    expect(init.headers['x-upload-content-length']).toBe('4096');
  });

  it('uploads files larger than one chunk in order', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'youtube');
    const d = await approvedDraft(ctx, dir, 'youtube', 20 * 1024 * 1024);
    await publishDraft(ctx, d.id, tool);
    const puts = fake.requests.filter((q) => q.method === 'PUT' && q.url === '/session/abc');
    expect(puts.length).toBe(3);
    expect(puts.map((p) => String(p.headers['content-range']).split('/')[0])).toEqual(['bytes 0-8388607', 'bytes 8388608-16777215', 'bytes 16777216-20971519']);
  });

  it('resumes an interrupted upload from the saved session instead of starting over', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'youtube');
    const d = await approvedDraft(ctx, dir, 'youtube', 20 * 1024 * 1024);
    let puts = 0;
    fake.override = (r) => (r.method === 'PUT' && r.url === '/session/abc' && !String(r.headers['content-range']).startsWith('bytes */') && ++puts === 2 ? { status: 503, body: {} } : undefined);
    expect(await code(publishDraft(ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    fake.override = () => undefined;
    const r = await publishDraft(ctx, d.id, tool);
    expect(r.post.platformPostId).toBe('vid_1');
    expect(fake.count('/upload/youtube/v3/videos')).toBe(1); // one session only
  });

  it('maps quotaExceeded to PLATFORM_ERROR with a quota category', async () => {
    const { ctx, dir } = setup();
    await connect(ctx, 'youtube');
    const d = await approvedDraft(ctx, dir, 'youtube');
    fake.override = (r) => (r.url.startsWith('/upload/youtube') ? { status: 403, body: { error: { errors: [{ reason: 'quotaExceeded' }] } } } : undefined);
    try {
      await publishDraft(ctx, d.id, tool);
      expect.unreachable();
    } catch (e) {
      expect((e as { details: { category: string } }).details.category).toBe('quota');
    }
    expect(requireDraft(ctx.db, d.id).state).toBe('APPROVED');
  });
});
describe('app credentials saved from the Studio', () => {
  const noEnv = { X_CLIENT_ID: '', X_CLIENT_SECRET: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' };
  it('a saved X app is used for sign-in and posting, and its secret is encrypted at rest', async () => {
    const { ctx, dir } = setup({ env: noEnv });
    expect(await code(() => authBegin(ctx, 'x'))).toBe('AUTH_REQUIRED');
    saveApp(ctx, 'x', 'saved_x_client_id', 'saved-x-secret-value');
    expect(appSource(ctx, 'x')).toBe('saved');
    const { authorizeUrl } = await connect(ctx, 'x');
    expect(new URL(authorizeUrl).searchParams.get('client_id')).toBe('saved_x_client_id');
    const tokenCall = fake.requests.find((q) => q.url === '/2/oauth2/token')!;
    expect(String(tokenCall.headers.authorization)).toBe(`Basic ${Buffer.from('saved_x_client_id:saved-x-secret-value').toString('base64')}`);
    expect(JSON.stringify(ctx.db.prepare('SELECT * FROM platform_setup').all())).not.toContain('saved-x-secret-value');
    const d = await approvedDraft(ctx, dir, 'x');
    expect(ctx.selectPublisher('x').dryRun).toBe(false);
    await publishDraft(ctx, d.id, tool);
  });
  it('the environment wins over a saved app', () => {
    const { ctx } = setup();
    saveApp(ctx, 'x', 'saved_x_client_id', 'secret-123456');
    expect(appSource(ctx, 'x')).toBe('env');
    expect(providerOf(ctx, 'x').clientId).toBe('xid');
  });
  it('rejects ids in the wrong shape, and Google without a secret', async () => {
    const { ctx } = setup({ env: noEnv });
    expect(await code(() => saveApp(ctx, 'x', 'has spaces in it'))).toBe('INVALID_INPUT');
    expect(await code(() => saveApp(ctx, 'youtube', 'not-a-google-id'))).toBe('INVALID_INPUT');
    expect(await code(() => saveApp(ctx, 'youtube', '1234-abc.apps.googleusercontent.com'))).toBe('INVALID_INPUT');
    saveApp(ctx, 'youtube', '1234-abc.apps.googleusercontent.com', 'g-secret-123');
    expect(storedApp(ctx, 'youtube')).toEqual({ clientId: '1234-abc.apps.googleusercontent.com', clientSecret: 'g-secret-123' });
    saveApp(ctx, 'youtube', '1234-abc.apps.googleusercontent.com'); // same app, no new secret: the old one is kept
    expect(storedApp(ctx, 'youtube').clientSecret).toBe('g-secret-123');
  });
  it('switching to a different app signs the old account out', async () => {
    const { ctx } = setup({ env: noEnv });
    saveApp(ctx, 'x', 'first_client_id_1');
    await connect(ctx, 'x');
    expect(listAccounts(ctx, 'x')[0]).toBeDefined();
    saveApp(ctx, 'x', 'second_client_id_2');
    expect(listAccounts(ctx, 'x')[0]).toBeUndefined();
  });
  it('the person can keep a connected platform in simulation', async () => {
    const { ctx } = setup();
    await connect(ctx, 'x');
    expect(ctx.selectPublisher('x').dryRun).toBe(false);
    setSimulate(ctx, 'x', true);
    expect(ctx.selectPublisher('x').dryRun).toBe(true);
    setSimulate(ctx, 'x', false);
    expect(ctx.selectPublisher('x').dryRun).toBe(false);
  });
});
describe('the Google app that ships with Poltergeist', () => {
  const noEnv = { X_CLIENT_ID: '', X_CLIENT_SECRET: '', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' };
  const appsFile = (content: unknown) => {
    const f = join(mkdtempSync(join(tmpdir(), 'pg-apps-')), 'oauth-apps.json');
    writeFileSync(f, typeof content === 'string' ? content : JSON.stringify(content));
    return f;
  };
  const bundled = { youtube: { client_id: '987-bundled.apps.googleusercontent.com', client_secret: 'GOCSPX-not-really-secret' } };
  it('is used when nothing else is set, signing in through the Studio origin with no path', async () => {
    const { ctx } = setup({ env: { ...noEnv, POLTERGEIST_OAUTH_APPS: appsFile(bundled) } });
    expect(appSource(ctx, 'youtube')).toBe('bundled');
    expect(redirectUri(ctx, 'youtube')).toBe('http://127.0.0.1:3000');
    const { authorizeUrl } = await connect(ctx, 'youtube');
    const q = new URL(authorizeUrl).searchParams;
    expect(q.get('client_id')).toBe('987-bundled.apps.googleusercontent.com');
    expect(q.get('redirect_uri')).toBe('http://127.0.0.1:3000');
    const token = fake.requests.find((r) => r.url === '/g/token')!;
    expect(new URLSearchParams(token.body.toString()).get('redirect_uri')).toBe('http://127.0.0.1:3000'); // must match the authorize request
    expect(listAccounts(ctx, 'youtube')[0]).toBeDefined();
  });
  it('the person’s own saved app and environment variables both win over it', () => {
    const file = appsFile(bundled);
    const { ctx } = setup({ env: { ...noEnv, POLTERGEIST_OAUTH_APPS: file } });
    saveApp(ctx, 'youtube', '111-mine.apps.googleusercontent.com', 'my-secret');
    expect(appSource(ctx, 'youtube')).toBe('saved');
    expect(providerOf(ctx, 'youtube').clientId).toBe('111-mine.apps.googleusercontent.com');
    const withEnv = setup({ env: { POLTERGEIST_OAUTH_APPS: file } }).ctx;
    expect(appSource(withEnv, 'youtube')).toBe('env');
  });
  it('a broken or missing file means no bundled app, never a crash', () => {
    expect(appSource(setup({ env: { ...noEnv, POLTERGEIST_OAUTH_APPS: appsFile('{not json') } }).ctx, 'youtube')).toBe('none');
    expect(appSource(setup({ env: { ...noEnv, POLTERGEIST_OAUTH_APPS: appsFile({ youtube: { client_id: 'nope' } }) } }).ctx, 'youtube')).toBe('none');
    expect(appSource(setup({ env: { ...noEnv } }).ctx, 'youtube')).toBe('none');
  });
  it('is never used for X', () => {
    const { ctx } = setup({ env: { ...noEnv, POLTERGEIST_OAUTH_APPS: appsFile({ ...bundled, x: { client_id: 'shared_x_client' } }) } });
    expect(appSource(ctx, 'x')).toBe('none');
  });
});
describe('X is off by default', () => {
  it('refuses to start an X sign-in and keeps X drafts simulated, even with an X app and a connected account', async () => {
    const live = setup();
    await connect(live.ctx, 'x');
    const { ctx } = setup({ env: { POLTERGEIST_X_LIVE: '' } });
    ctx.db.exec(`INSERT INTO accounts (id, platform, external_id, handle, state, created_at, updated_at) VALUES ('acct_00000000000000aa','x','42','@ghost','connected',0,0)`);
    expect(await code(() => authBegin(ctx, 'x'))).toBe('AUTH_REQUIRED');
    expect(ctx.selectPublisher('x').dryRun).toBe(true);
  });
});
