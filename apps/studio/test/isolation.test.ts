/**
 * Task 36 prep: two real accounts (Better Auth sign-up, session cookies) each create their own chats, channels, formats,
 * library tags and schedules through the Studio's own routes. Neither can read, change or delete the other's, by listing,
 * by id, or by pointing the workspace cookie at the other workspace.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
const { auth } = await import('../src/lib/auth.ts');
const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { getViewer } = await import('../src/lib/viewer.ts');
const { setEmailTransportForTests } = await import('../src/lib/email.ts');
const ws = await import('../src/lib/workspaces.ts');
const { asset, scheduledPost } = await import('../src/lib/db/schema.ts');
const chats = await import('../src/app/api/chats/route.ts');
const chat = await import('../src/app/api/chats/[id]/route.ts');
const channels = await import('../src/app/api/channels/route.ts');
const channelOne = await import('../src/app/api/channels/[id]/route.ts');
const formats = await import('../src/app/api/formats/route.ts');
const formatOne = await import('../src/app/api/formats/[id]/route.ts');
const libraryOne = await import('../src/app/api/library/[id]/route.ts');
const scheduleOne = await import('../src/app/api/schedules/[id]/route.ts');

let ip = 0;
async function account(email: string) {
  const res = await auth.handler(
    new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', 'x-forwarded-for': `10.9.0.${++ip}` },
      body: JSON.stringify({ email, password: 'a-long-enough-password', name: email.split('@')[0] }),
    }),
  );
  expect(res.status, email).toBe(200);
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  const viewer = (await getViewer(new Headers({ cookie })))!;
  return { cookie, id: viewer.id, workspace: viewer.workspace.id };
}
const req = (path: string, method: string, cookie: string, body?: unknown, workspace?: string) =>
  new Request(`http://127.0.0.1:3000${path}`, {
    method,
    headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-poltergeist': '1', 'content-type': 'application/json', cookie: workspace ? `${cookie}; ${ws.WORKSPACE_COOKIE}=${workspace}` : cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const json = async (r: Response) => (await r.json()) as Record<string, unknown>;

let a: Awaited<ReturnType<typeof account>>;
let b: Awaited<ReturnType<typeof account>>;
const mine: { chat: string; channel: string; format: string; asset: string; schedule: string } = { chat: '', channel: '', format: '', asset: '', schedule: '' };

beforeAll(async () => {
  vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret-0123456789abcdef0123456789abcdef');
  vi.stubEnv('DATABASE_URL', 'postgres://unused.example/db');
  vi.stubEnv('POLTERGEIST_SIGNUP', 'open');
  await getDb();
  setEmailTransportForTests(async () => undefined);
  a = await account('alice-iso@example.com');
  b = await account('bob-iso@example.com');
  expect(a.workspace).not.toBe(b.workspace);
  // Alice makes one of everything in her personal workspace.
  mine.chat = String((await json(await chats.POST(req('/api/chats', 'POST', a.cookie, {})))).id);
  mine.channel = String(((await json(await channels.POST(req('/api/channels', 'POST', a.cookie, { name: 'Alice Shorts' })))).channel as { id: string }).id);
  mine.format = String(((await json(await formats.POST(req('/api/formats', 'POST', a.cookie, { name: 'Alice format', instructions: 'secret recipe' })))).format as { id: string }).id);
  const db = await getDb();
  mine.asset = 'ast_' + 'a'.repeat(20);
  await db.insert(asset).values({ id: mine.asset, workspaceId: a.workspace, kind: 'video', origin: 'upload', name: 'alice.mp4', mediaRef: 'a'.repeat(16) });
  mine.schedule = 'sch_' + 'a'.repeat(16);
  await db.insert(scheduledPost).values({ id: mine.schedule, workspaceId: a.workspace, draftId: 'd_0000000001', platform: 'youtube', rev: 1, contentHash: 'h', publishAt: new Date(Date.now() + 3600_000) });
});
afterAll(async () => {
  vi.unstubAllEnvs();
  setEmailTransportForTests(undefined);
  await resetDbForTests();
});

describe('two accounts', () => {
  it('lists show only your own workspace, even with the other workspace in the cookie', async () => {
    for (const cookieWs of [undefined, a.workspace]) {
      const c = await json(await chats.GET(req('/api/chats', 'GET', b.cookie, undefined, cookieWs)));
      expect(JSON.stringify(c)).not.toContain(mine.chat);
      const ch = await json(await channels.GET(req('/api/channels', 'GET', b.cookie, undefined, cookieWs)));
      expect(JSON.stringify(ch)).not.toContain('Alice Shorts');
      const f = await json(await formats.GET(req('/api/formats', 'GET', b.cookie, undefined, cookieWs)));
      expect(JSON.stringify(f)).not.toContain('secret recipe');
      expect((f.formats as { builtin: boolean }[]).every((x) => x.builtin)).toBe(true);
    }
    // And Alice sees hers.
    expect(JSON.stringify(await json(await channels.GET(req('/api/channels', 'GET', a.cookie))))).toContain('Alice Shorts');
  });

  it("cannot read, change or delete the other's things by id", async () => {
    expect((await chat.GET(req(`/api/chats/${mine.chat}`, 'GET', b.cookie), params(mine.chat))).status).toBe(404);
    expect((await chat.PATCH(req(`/api/chats/${mine.chat}`, 'PATCH', b.cookie, { title: 'pwned' }), params(mine.chat))).status).toBe(404);
    await chat.DELETE(req(`/api/chats/${mine.chat}`, 'DELETE', b.cookie), params(mine.chat));
    expect((await chat.GET(req(`/api/chats/${mine.chat}`, 'GET', a.cookie), params(mine.chat))).status).toBe(200);

    expect((await channelOne.GET(req(`/api/channels/${mine.channel}`, 'GET', b.cookie), params(mine.channel))).status).toBe(404);
    expect((await channelOne.PATCH(req(`/api/channels/${mine.channel}`, 'PATCH', b.cookie, { name: 'pwned' }), params(mine.channel))).status).toBe(404);
    await channelOne.DELETE(req(`/api/channels/${mine.channel}`, 'DELETE', b.cookie), params(mine.channel));
    expect((await channelOne.GET(req(`/api/channels/${mine.channel}`, 'GET', a.cookie), params(mine.channel))).status).toBe(200);

    expect((await formatOne.PUT(req(`/api/formats/${mine.format}`, 'PUT', b.cookie, { name: 'pwned' }), params(mine.format))).status).toBe(404);
    expect((await formatOne.DELETE(req(`/api/formats/${mine.format}`, 'DELETE', b.cookie), params(mine.format))).status).toBe(404);

    expect((await libraryOne.PATCH(req(`/api/library/${mine.asset}`, 'PATCH', b.cookie, { tags: ['pwned'] }), params(mine.asset))).status).toBe(404);

    expect((await scheduleOne.DELETE(req(`/api/schedules/${mine.schedule}`, 'DELETE', b.cookie), params(mine.schedule))).status).toBe(409);
    const db = await getDb();
    const rows = await db.select().from(scheduledPost);
    expect(rows.find((r) => r.id === mine.schedule)!.state).toBe('scheduled');
    const tags = (await db.select().from(asset)).find((x) => x.id === mine.asset)!.tags;
    expect(tags).toEqual([]);
  });

  it('cannot act in the other workspace by naming it in the cookie', async () => {
    const r = await channels.POST(req('/api/channels', 'POST', b.cookie, { name: 'Planted' }, a.workspace));
    expect(r.status).toBe(201);
    const listA = JSON.stringify(await json(await channels.GET(req('/api/channels', 'GET', a.cookie))));
    expect(listA).not.toContain('Planted');
  });

  it('refuses everything without a session', async () => {
    expect((await chats.GET(req('/api/chats', 'GET', ''))).status).toBe(401);
    expect((await formats.GET(req('/api/formats', 'GET', ''))).status).toBe(401);
  });
});
