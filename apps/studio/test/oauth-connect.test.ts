/**
 * OAuth sign-in through the Studio routes (Req 9): the authorize URL reaches the browser with its real `state`, and the
 * callback with that state finds the pending sign-in. Regression for redaction turning `state=` into "[REDACTED]".
 */
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openAndMigrate, type Db } from '@poltergeist/shared';
import { serveHttp } from '@poltergeist/shared/http';

const base = 23000 + Math.floor(Math.random() * 6000);
const STUDIO_TOKEN = randomBytes(32).toString('hex');
Object.assign(process.env, {
  POLTERGEIST_PG: 'memory',
  POLTERGEIST_STUDIO_TOKEN: STUDIO_TOKEN,
  POLTERGEIST_AGENT_TOKEN: randomBytes(32).toString('hex'),
  POLTERGEIST_DEV_PORT_BASE: String(base),
});
delete process.env.POLTERGEIST_SERVER_ORIGIN;
delete process.env.BETTER_AUTH_SECRET;
delete process.env.DATABASE_URL;

const { normalizeResult } = await import('../src/lib/router/normalize.ts');
const { exactResultAllowed } = await import('../src/lib/hosted/mcp.ts');
const connect = await import('../src/app/api/connections/[platform]/connect/route.ts');
const callback = await import('../src/app/auth/callback/[platform]/route.ts');
const { buildContext } = await import('../../../servers/mcp-social/src/context.ts');
const { MIGRATIONS } = await import('../../../servers/mcp-social/src/db/migrations.ts');
const { createSocialServer } = await import('../../../servers/mcp-social/src/server.ts');
const { DEFAULT_ENDPOINTS } = await import('../../../servers/mcp-social/src/platforms/endpoints.ts');
const { FakePlatform } = await import('../../../servers/mcp-social/test/fake-platform.ts');

const STATE = 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWpr';
const authBeginResult = () => ({
  structuredContent: { type: 'auth_begin', platform: 'youtube', authorize_url: `https://accounts.google.com/o/oauth2/v2/auth?client_id=1-a.apps.googleusercontent.com&state=${STATE}&code_challenge=abcdefgh`, expires_at: '2030-01-01T00:00:00Z' },
});

describe('normalizeResult', () => {
  it('keeps the exact state when asked, and still redacts it by default', () => {
    const exact = normalizeResult(authBeginResult(), 'social-studio', { exact: true });
    expect(exact.ok && String(exact.data.authorize_url)).toContain(`state=${STATE}`);
    const redacted = normalizeResult(authBeginResult(), 'social-studio');
    expect(redacted.ok && String(redacted.data.authorize_url)).toContain('state=[REDACTED]');
    expect(redacted.ok && String(redacted.data.authorize_url)).not.toContain(STATE);
  });
  it('always redacts errors', () => {
    const err = normalizeResult({ isError: true, structuredContent: { type: 'error', error: { code: 'AUTH_REQUIRED', message: `bad state=${STATE}` } } }, 'social-studio', { exact: true });
    expect(!err.ok && err.error.message).toBe('bad state=[REDACTED]');
  });
  it('allows the exact path only for the listed Studio-route tools', () => {
    expect(exactResultAllowed('social-studio', 'auth_begin')).toBe(true);
    expect(exactResultAllowed('social', 'get_draft')).toBe(true);
    for (const [server, tool] of [['social', 'auth_begin'], ['social-studio', 'auth_complete'], ['social-studio', 'setup_status'], ['media', 'ingest_upload'], ['analytics', 'fetch_metrics']] as const) {
      expect(exactResultAllowed(server, tool), `${server}/${tool}`).toBe(false);
    }
  });
});

let fake: InstanceType<typeof FakePlatform>;
let studio: Server;
let db: Db;
beforeAll(async () => {
  fake = await new FakePlatform().start();
  db = openAndMigrate(':memory:', MIGRATIONS);
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    POLTERGEIST_SECRET_KEY: randomBytes(32).toString('base64'),
    GOOGLE_CLIENT_ID: '12345-abcdef.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'google-test-secret',
    POLTERGEIST_OAUTH_REDIRECT_BASE: 'http://127.0.0.1:3000',
    POLTERGEIST_OAUTH_APPS: '/nonexistent/oauth-apps.json',
  };
  // The authorize address is Google's real one (the route only follows trusted hosts; it is never fetched here).
  // Token exchange and the channel lookup go to the fake platform.
  const endpoints = { ...fake.endpoints(), googleAuthorize: DEFAULT_ENDPOINTS.googleAuthorize };
  studio = serveHttp({ name: 'social-studio-test', port: base + 2, token: STUDIO_TOKEN, allowedHosts: [], build: () => createSocialServer(buildContext(db, 'studio', env, { endpoints })) });
  await new Promise<void>((r) => (studio.listening ? r() : studio.once('listening', () => r())));
  expect((studio.address() as AddressInfo).port).toBe(base + 2);
});
afterAll(() => {
  studio?.close();
  fake?.stop();
  db?.close();
});
const req = (path: string, method: string, body?: unknown, extra: Record<string, string> = {}) =>
  new Request(`http://127.0.0.1:3000${path}`, {
    method,
    headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-poltergeist': '1', 'content-type': 'application/json', ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (platform: string) => ({ params: Promise.resolve({ platform }) });

describe('connect and callback routes', () => {
  it('send a real state to the platform and finish the sign-in with it', async () => {
    const begun = await connect.POST(req('/api/connections/youtube/connect', 'POST', {}), params('youtube'));
    expect(begun.status).toBe(200);
    const { authorizeUrl } = (await begun.json()) as { authorizeUrl: string };
    const state = new URL(authorizeUrl).searchParams.get('state')!;
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes, base64url
    expect(authorizeUrl).not.toContain('REDACTED');
    expect(db.prepare('SELECT COUNT(*) AS n FROM oauth_pending').get()).toEqual({ n: 1 });

    const done = await callback.GET(req(`/auth/callback/youtube?code=the-code&state=${encodeURIComponent(state)}`, 'GET'), params('youtube'));
    expect(done.status).toBe(303);
    const back = new URL(done.headers.get('location')!);
    expect(back.pathname).toBe('/connections');
    expect(back.searchParams.get('result')).toBe('connected');
    expect(db.prepare('SELECT COUNT(*) AS n FROM oauth_pending').get()).toEqual({ n: 0 }); // single use
    expect(db.prepare("SELECT external_id, state FROM accounts WHERE platform='youtube'").all()).toEqual([{ external_id: fake.youtubeChannel.id, state: 'connected' }]);
  });
});

describe('returning to the séance a sign-in started from', () => {
  const COOKIE = 'poltergeist_connect_chat';
  /** Starts a sign-in (optionally from a séance) and returns its state and the cookie the route set. */
  async function begin(chatId?: string) {
    const r = await connect.POST(req('/api/connections/youtube/connect', 'POST', chatId ? { chatId } : {}), params('youtube'));
    expect(r.status).toBe(200);
    const { authorizeUrl } = (await r.json()) as { authorizeUrl: string };
    return { state: new URL(authorizeUrl).searchParams.get('state')!, setCookie: r.headers.get('set-cookie') };
  }
  const finish = (state: string, cookie?: string, query = '') =>
    callback.GET(req(`/auth/callback/youtube?code=the-code&state=${encodeURIComponent(state)}${query}`, 'GET', undefined, cookie ? { cookie } : {}), params('youtube'));
  let mine: string;
  let theirs: string;
  beforeAll(async () => {
    const { createChat } = await import('../src/lib/store/pg-chats.ts');
    const { getDb } = await import('../src/lib/db/client.ts');
    const schema = await import('../src/lib/db/schema.ts');
    const pg = await getDb();
    await pg.insert(schema.user).values({ id: 'u-other', name: 'O', email: 'o@x.test' }).onConflictDoNothing();
    await pg.insert(schema.workspace).values({ id: 'wsOther', name: 'Other' }).onConflictDoNothing();
    mine = await createChat('local', 'local'); // the local viewer's workspace
    theirs = await createChat('wsOther', 'u-other');
  });
  it('remembers the séance in a short, httpOnly, SameSite=Lax cookie that only the callback path receives', async () => {
    const { setCookie } = await begin(mine);
    expect(setCookie).toContain(`${COOKIE}=${mine}`);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Lax/);
    expect(setCookie).toMatch(/Max-Age=900/);
    expect(setCookie).toContain('Path=/auth/callback');
  });
  it('sends the person back to the séance with the platform that connected', async () => {
    const { state, setCookie } = await begin(mine);
    const done = await finish(state, setCookie!.split(';')[0]);
    expect(done.status).toBe(303);
    const back = new URL(done.headers.get('location')!);
    expect(`${back.pathname}${back.search}`).toBe(`/?c=${mine}&connected=youtube`);
    expect(done.headers.get('set-cookie')).toMatch(/poltergeist_connect_chat=; .*Max-Age=0/); // used once
  });
  it('says why when the platform sends the person back with an error', async () => {
    const { setCookie } = await begin(mine);
    const done = await callback.GET(req('/auth/callback/youtube?error=access_denied', 'GET', undefined, { cookie: setCookie!.split(';')[0] }), params('youtube'));
    expect(`${new URL(done.headers.get('location')!).pathname}${new URL(done.headers.get('location')!).search}`).toBe(`/?c=${mine}&connect_error=denied&platform=youtube`);
  });
  it('does not set the cookie for a séance of another workspace or for a made-up id', async () => {
    expect((await begin(theirs)).setCookie).toBeNull();
    expect((await begin('c_0000000000000000')).setCookie).toBeNull();
    const bad = await connect.POST(req('/api/connections/youtube/connect', 'POST', { chatId: '../../x' }), params('youtube'));
    expect(bad.headers.get('set-cookie')).toBeNull();
  });
  it('ignores a cookie that names a séance of another workspace, or is not a chat id, and falls back to /connections', async () => {
    for (const value of [theirs, '../../etc/passwd', 'c_zzzzzzzzzzzzzzzz']) {
      const { state } = await begin();
      const done = await finish(state, `${COOKIE}=${encodeURIComponent(value)}`);
      const back = new URL(done.headers.get('location')!);
      expect(back.pathname, value).toBe('/connections');
      expect(back.searchParams.get('result')).toBe('connected');
      expect(done.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    }
  });
  it('without a cookie it is the old /connections redirect', async () => {
    const { state } = await begin();
    const done = await finish(state);
    expect(new URL(done.headers.get('location')!).pathname).toBe('/connections');
    expect(done.headers.get('set-cookie')).toBeNull();
  });
});
