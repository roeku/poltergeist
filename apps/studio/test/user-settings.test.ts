/**
 * Per-user model settings in Postgres (Req 20.6), the hosted rule that server keys are never shared, the SSRF check on
 * provider URLs, and the internal API that hands a user's settings to the agent process.
 */
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.POLTERGEIST_PG = 'memory';
process.env.POLTERGEIST_SECRET_KEY = randomBytes(32).toString('base64');

const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { user, userSettings } = await import('../src/lib/db/schema.ts');
const { UserSettings } = await import('../src/lib/store/user-settings.ts');
const { LlmService } = await import('../src/lib/agent/llm.ts');
const { llmEnv } = await import('../src/lib/services.ts');
const { checkPublicUrl, isPrivateAddress } = await import('../src/lib/security/public-url.ts');
const { requireInternal } = await import('../src/lib/security/internal.ts');
const { eq } = await import('drizzle-orm');

async function addUser(id: string) {
  const db = await getDb();
  await db.insert(user).values({ id, name: id, email: `${id}@example.com`, emailVerified: true }).onConflictDoNothing();
}

beforeAll(async () => {
  await getDb();
  await addUser('alice');
  await addUser('bob');
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => resetDbForTests());

describe('per-user settings', () => {
  it('keeps each user apart and never stores the key in the clear', async () => {
    const alice = new UserSettings('alice');
    await alice.set('llm', { provider: 'anthropic', model: 'm', apiKey: 'sk-ant-alice-secret-1234' });
    expect(await alice.get('llm')).toMatchObject({ apiKey: 'sk-ant-alice-secret-1234' });
    expect(await new UserSettings('bob').get('llm')).toBeUndefined();
    const db = await getDb();
    const raw = await db.select().from(userSettings).where(eq(userSettings.userId, 'alice'));
    expect(JSON.stringify(raw)).not.toContain('alice-secret');
  });

  it('binds a value to its user: a row copied to someone else does not decrypt', async () => {
    const db = await getDb();
    const [row] = await db.select().from(userSettings).where(eq(userSettings.userId, 'alice'));
    await db.insert(userSettings).values({ userId: 'bob', key: 'llm', valueEnc: row!.valueEnc }).onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { valueEnc: row!.valueEnc } });
    expect(await new UserSettings('bob').get('llm')).toBeUndefined();
    await new UserSettings('bob').delete('llm');
  });

  it('copies the local user\'s old settings over once', async () => {
    const legacyData = new Map<string, unknown>([['llm', { provider: 'openai', model: 'gpt', apiKey: 'sk-old-0000' }]]);
    const legacy = { get: (k: string) => legacyData.get(k) as never, set: (k: string, v: unknown) => void legacyData.set(k, v), delete: (k: string) => void legacyData.delete(k) };
    const local = new UserSettings('local', process.env, legacy);
    expect(await local.get('llm')).toMatchObject({ model: 'gpt' });
    legacyData.set('llm', { provider: 'openai', model: 'changed-later' });
    expect(await local.get('llm')).toMatchObject({ model: 'gpt' }); // Postgres now wins
    await local.delete('llm');
    expect(legacyData.has('llm')).toBe(false);
  });

  it('serves a user their own model through the service', async () => {
    const svc = new LlmService(new UserSettings('alice'), {});
    expect((await svc.view()).keyLast4).toBe('1234');
    await expect(new LlmService(new UserSettings('bob'), {}).resolveConfig()).rejects.toMatchObject({ code: 'LLM_NOT_CONFIGURED' });
  });
});

describe('server keys are never shared when many people use the Studio', () => {
  it('drops provider keys from the environment once sign-in is on', () => {
    const env = { ANTHROPIC_API_KEY: 'owner', OPENAI_API_KEY: 'owner', GOOGLE_GENERATIVE_AI_API_KEY: 'owner', OPENAI_COMPATIBLE_API_KEY: 'owner', OTHER: 'x' } as unknown as NodeJS.ProcessEnv;
    vi.stubEnv('BETTER_AUTH_SECRET', 'x'.repeat(40));
    vi.stubEnv('DATABASE_URL', 'postgres://db');
    expect(llmEnv(env)).toEqual({ OTHER: 'x' });
    vi.stubEnv('DATABASE_URL', '');
    expect(llmEnv(env)).toEqual(env); // local development keeps the override (Req 2A.5)
  });
});

describe('provider URLs on the hosted Studio (SSRF)', () => {
  const resolveTo = (ips: string[]) => async () => ips;
  it.each(['10.0.0.5', '127.0.0.1', '169.254.169.254', '172.20.1.1', '192.168.1.10', '100.76.166.57', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0'])('rejects %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
  it('accepts a public https endpoint', async () => {
    expect(await checkPublicUrl('https://api.example.com/v1', resolveTo(['93.184.216.34']))).toEqual({ ok: true });
  });
  it('rejects http, credentials in the URL, local names, and names that resolve privately', async () => {
    expect((await checkPublicUrl('http://api.example.com/v1', resolveTo(['93.184.216.34']))).ok).toBe(false);
    expect((await checkPublicUrl('https://u:p@api.example.com/v1', resolveTo(['93.184.216.34']))).ok).toBe(false);
    expect((await checkPublicUrl('https://localhost:8000/v1')).ok).toBe(false);
    expect((await checkPublicUrl('https://m1-server.local/v1')).ok).toBe(false);
    expect((await checkPublicUrl('https://rebind.example.com/v1', resolveTo(['93.184.216.34', '10.0.0.1']))).ok).toBe(false);
    expect((await checkPublicUrl('https://[::1]/v1')).ok).toBe(false);
  });
});

describe('internal API guard', () => {
  const req = (headers: Record<string, string>) => new Request('http://127.0.0.1:3000/api/internal/model', { headers: { host: '127.0.0.1:3000', ...headers } });
  const TOKEN = 't'.repeat(48);

  it('requires the internal token and a user when a token is configured', () => {
    vi.stubEnv('POLTERGEIST_INTERNAL_TOKEN', TOKEN);
    expect(requireInternal(req({ 'x-poltergeist-user': 'alice', authorization: `Bearer ${TOKEN}` }))).toEqual({ userId: 'alice', mode: 'session' });
    expect(requireInternal(req({ 'x-poltergeist-user': 'alice' }))).toBeInstanceOf(Response);
    expect(requireInternal(req({ 'x-poltergeist-user': 'alice', authorization: 'Bearer wrong' }))).toBeInstanceOf(Response);
    expect(requireInternal(req({ authorization: `Bearer ${TOKEN}` }))).toBeInstanceOf(Response);
    expect(requireInternal(req({ 'x-poltergeist-user': '../x', authorization: `Bearer ${TOKEN}` }))).toBeInstanceOf(Response);
  });

  it('refuses browsers outright', () => {
    vi.stubEnv('POLTERGEIST_INTERNAL_TOKEN', TOKEN);
    const r = requireInternal(req({ 'x-poltergeist-user': 'alice', authorization: `Bearer ${TOKEN}`, origin: 'http://127.0.0.1:3000' }));
    expect(r).toBeInstanceOf(Response);
    expect((r as Response).status).toBe(403);
  });

  it('without a token, serves only the local user on loopback in local development', () => {
    vi.stubEnv('POLTERGEIST_INTERNAL_TOKEN', '');
    vi.stubEnv('BETTER_AUTH_SECRET', '');
    vi.stubEnv('VERCEL', '');
    expect(requireInternal(req({ 'x-poltergeist-user': 'local' }))).toEqual({ userId: 'local', mode: 'local' });
    expect(requireInternal(req({ 'x-poltergeist-user': 'alice' }))).toBeInstanceOf(Response);
    expect(requireInternal(new Request('http://evil.example/api/internal/model', { headers: { host: 'evil.example', 'x-poltergeist-user': 'local' } }))).toBeInstanceOf(Response);
    vi.stubEnv('NODE_ENV', 'production');
    expect(requireInternal(req({ 'x-poltergeist-user': 'local' }))).toBeInstanceOf(Response);
  });

  it('answers with the user\'s own settings, and 409 when they have none', async () => {
    vi.stubEnv('POLTERGEIST_INTERNAL_TOKEN', TOKEN);
    const { GET } = await import('../src/app/api/internal/model/route.ts');
    await new UserSettings('alice').set('llm', { provider: 'anthropic', model: 'claude-x', apiKey: 'sk-ant-alice-9999', verifiedAt: '2026-11-23T00:00:00Z', toolCallingOk: true });
    const ok = await GET(req({ 'x-poltergeist-user': 'alice', authorization: `Bearer ${TOKEN}` }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');
    expect(await ok.json()).toEqual({ type: 'model', provider: 'anthropic', model: 'claude-x', apiKey: 'sk-ant-alice-9999', contextWindowTokens: 200_000 });
    const none = await GET(req({ 'x-poltergeist-user': 'bob', authorization: `Bearer ${TOKEN}` }));
    expect(none.status).toBe(409);
    expect(JSON.stringify(await none.json())).not.toContain('sk-');
  });
});
