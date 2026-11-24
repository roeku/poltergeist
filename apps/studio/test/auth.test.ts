/**
 * Sign-in and the viewer (Req 20.1, 20.2): Better Auth email and password on PGlite, local mode, and failing closed.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Better Auth reads its secret when the module loads, so set the environment before importing it.
process.env.POLTERGEIST_PG = 'memory';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';

const { auth, authConfigured } = await import('../src/lib/auth.ts');
const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { getViewer, LOCAL_VIEWER } = await import('../src/lib/viewer.ts');
const { route } = await import('../src/lib/security/http.ts');
const { sql } = await import('drizzle-orm');
const { createAuth } = await import('../src/lib/auth.ts');
const { setEmailTransportForTests } = await import('../src/lib/email.ts');

function configure(on: boolean) {
  vi.stubEnv('BETTER_AUTH_SECRET', on ? SECRET : '');
  vi.stubEnv('DATABASE_URL', on ? 'postgres://unused.example/db' : '');
  vi.stubEnv('POLTERGEIST_SIGNUP', 'open'); // invite-only sign-up is covered in workspaces.test.ts
}

beforeAll(async () => {
  configure(true);
  await getDb();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => resetDbForTests());

let ip = 0;
// Sign-up is rate limited per client address; give each test sign-up its own.
const client = () => ({ 'x-forwarded-for': `10.0.0.${++ip}` });

async function signUp(email: string): Promise<string> {
  const res = await auth.handler(
    new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', ...client() },
      body: JSON.stringify({ email, password: 'a-long-enough-password', name: 'Test' }),
    }),
  );
  expect(res.status).toBe(200);
  const cookie = res.headers.get('set-cookie') ?? '';
  expect(cookie).toContain('better-auth.session_token=');
  return cookie.split(';')[0]!;
}

describe('database', () => {
  it('migrates every Studio table on PGlite', async () => {
    const db = await getDb();
    const r = await db.execute(sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`);
    const names = (r.rows as { table_name: string }[]).map((x) => x.table_name);
    for (const t of ['account', 'chat', 'chat_event', 'clip_specs', 'invitation', 'jobs', 'session', 'user', 'user_settings', 'verification', 'workspace', 'workspace_member']) expect(names).toContain(t);
  });
});

describe('sign-in', () => {
  it('needs both a secret and a real database to count as configured', () => {
    configure(true);
    expect(authConfigured()).toBe(true);
    vi.stubEnv('DATABASE_URL', '');
    expect(authConfigured()).toBe(false);
    vi.stubEnv('DATABASE_URL', 'postgres://x');
    vi.stubEnv('BETTER_AUTH_SECRET', 'short');
    expect(authConfigured()).toBe(false);
  });

  it('signs up with email and password and resolves the viewer from the session cookie', async () => {
    configure(true);
    const cookie = await signUp('alice@example.com');
    const viewer = await getViewer(new Headers({ cookie }));
    expect(viewer).toMatchObject({ email: 'alice@example.com', mode: 'session' });
    expect(viewer!.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(viewer!.id).not.toBe('local');
  });
  it('gives every new account a personal workspace it owns (Req 28.1)', async () => {
    configure(true);
    const cookie = await signUp('owner@example.com');
    const viewer = (await getViewer(new Headers({ cookie })))!;
    const db = await getDb();
    const ws = await db.execute(sql`select w.id, w.personal, m.role from workspace w join workspace_member m on m.workspace_id = w.id where m.user_id = ${viewer.id}`);
    expect(ws.rows).toEqual([{ id: viewer.id, personal: true, role: 'owner' }]);
  });

  it('rejects short passwords and wrong passwords', async () => {
    configure(true);
    const short = await auth.handler(
      new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', ...client() },
        body: JSON.stringify({ email: 'bob@example.com', password: 'short', name: 'Bob' }),
      }),
    );
    expect(short.status).toBe(400);
    await signUp('carol@example.com');
    const wrong = await auth.handler(
      new Request('http://127.0.0.1:3000/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', ...client() },
        body: JSON.stringify({ email: 'carol@example.com', password: 'not-the-password!!' }),
      }),
    );
    expect(wrong.status).toBe(401);
  });

  it('treats a missing or forged cookie as signed out', async () => {
    configure(true);
    expect(await getViewer(new Headers())).toBeNull();
    expect(await getViewer(new Headers({ cookie: 'better-auth.session_token=forged.value' }))).toBeNull();
  });
});

describe('local mode and failing closed', () => {
  it('admits the single local user only in development without sign-in', async () => {
    configure(false);
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('VERCEL', '');
    expect(await getViewer(new Headers())).toEqual(LOCAL_VIEWER);
    vi.stubEnv('NODE_ENV', 'production');
    expect(await getViewer(new Headers())).toBeNull();
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('VERCEL', '1');
    expect(await getViewer(new Headers())).toBeNull();
  });

  it('answers 401 from every wrapped route when nobody is signed in', async () => {
    configure(false);
    vi.stubEnv('NODE_ENV', 'production');
    const res = await route(new Request('http://127.0.0.1:3000/api/settings', { headers: { host: '127.0.0.1:3000' } }), () => Response.json({ leaked: true }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to use the Studio.' } });
  });

  it('rate limits repeated sign-ups from one address', async () => {
    configure(true);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await auth.handler(
        new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', 'x-forwarded-for': '10.9.9.9' },
          body: JSON.stringify({ email: `spam${i}@example.com`, password: 'a-long-enough-password', name: 'S' }),
        }),
      );
      statuses.push(r.status);
    }
    expect(statuses).toContain(429);
  });

  it('passes the viewer to the route handler', async () => {
    configure(true);
    const cookie = await signUp('dave@example.com');
    const res = await route(new Request('http://127.0.0.1:3000/api/settings', { headers: { host: '127.0.0.1:3000', cookie } }), ({ viewer }) => Response.json({ email: viewer.email }));
    expect(await res.json()).toEqual({ email: 'dave@example.com' });
  });
});

describe('email verification and password reset (Req 20.7)', () => {
  const mail: { to: string; subject: string; text: string }[] = [];
  const strict = createAuth({ requireVerification: true });
  const post = (path: string, body: unknown) =>
    strict.handler(
      new Request(`http://127.0.0.1:3000/api/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', ...client() },
        body: JSON.stringify(body),
      }),
    );
  const linkIn = (text: string) => /https?:\/\/\S+/.exec(text)![0];
  const settle = () => new Promise((r) => setTimeout(r, 50));

  beforeAll(() => setEmailTransportForTests(async (e) => void mail.push(e)));
  afterAll(() => setEmailTransportForTests(undefined));

  it('sends a confirmation link on sign-up and refuses sign-in until it is opened', async () => {
    configure(true);
    const up = await post('sign-up/email', { email: 'erin@example.com', password: 'a-long-enough-password', name: 'Erin' });
    expect(up.status).toBe(200);
    expect(up.headers.get('set-cookie') ?? '').not.toContain('better-auth.session_token=');
    await settle();
    const confirm = mail.find((m) => m.to === 'erin@example.com' && m.subject.includes('Confirm'))!;
    expect(confirm).toBeTruthy();
    expect(linkIn(confirm.text)).toContain('/api/auth/verify-email?token=');

    const early = await post('sign-in/email', { email: 'erin@example.com', password: 'a-long-enough-password' });
    expect(early.status).toBe(403);

    const verify = await strict.handler(new Request(linkIn(confirm.text), { headers: client() }));
    expect([200, 302]).toContain(verify.status);
    const cookie = (verify.headers.get('set-cookie') ?? '').split(';')[0]!;
    expect(cookie).toContain('better-auth.session_token=');
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    expect(await getViewer(new Headers({ cookie }))).toMatchObject({ email: 'erin@example.com', mode: 'session' });

    const later = await post('sign-in/email', { email: 'erin@example.com', password: 'a-long-enough-password' });
    expect(later.status).toBe(200);
  });

  it('does not admit an unverified session when verification is required', async () => {
    configure(true);
    const cookie = await signUp('frank@example.com'); // the lenient instance issues a session at once
    expect(await getViewer(new Headers({ cookie }))).not.toBeNull();
    vi.stubEnv('RESEND_API_KEY', 're_test_only');
    expect(await getViewer(new Headers({ cookie }))).toBeNull();
  });

  it('resets a forgotten password by email, once', async () => {
    configure(true);
    await signUp('gina@example.com');
    const before = mail.length;
    const ask = await post('request-password-reset', { email: 'gina@example.com', redirectTo: '/reset-password' });
    expect(ask.status).toBe(200);
    // Unknown addresses get the same answer, and no email.
    const unknown = await post('request-password-reset', { email: 'nobody@example.com', redirectTo: '/reset-password' });
    expect(unknown.status).toBe(200);
    await settle();
    const sent = mail.slice(before);
    expect(sent.map((m) => m.to)).toEqual(['gina@example.com']);
    const token = /reset-password\/([^?\s]+)/.exec(linkIn(sent[0]!.text))![1]!;

    expect((await post('reset-password', { newPassword: 'a-brand-new-password', token })).status).toBe(200);
    expect((await post('reset-password', { newPassword: 'another-new-password!', token })).status).toBe(400);
    // Gina never confirmed her email, so check the password itself through the lenient instance.
    const signIn = (password: string) =>
      auth.handler(
        new Request('http://127.0.0.1:3000/api/auth/sign-in/email', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', ...client() },
          body: JSON.stringify({ email: 'gina@example.com', password }),
        }),
      );
    expect((await signIn('a-long-enough-password')).status).toBe(401);
    expect((await signIn('a-brand-new-password')).status).toBe(200);
  });
});
