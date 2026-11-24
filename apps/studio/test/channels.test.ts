/** Channels (Req 28.5): owner-only edits, unique names per workspace, séances in channels, isolation between workspaces. */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const { auth } = await import('../src/lib/auth.ts');
const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { getViewer } = await import('../src/lib/viewer.ts');
const ws = await import('../src/lib/workspaces.ts');
const channelsRoute = await import('../src/app/api/channels/route.ts');
const channelRoute = await import('../src/app/api/channels/[id]/route.ts');
const chats = await import('../src/app/api/chats/route.ts');
const chatRoute = await import('../src/app/api/chats/[id]/route.ts');
beforeAll(async () => {
  await getDb();
});
function env() {
  vi.stubEnv('BETTER_AUTH_SECRET', SECRET);
  vi.stubEnv('DATABASE_URL', 'postgres://unused.example/db');
  vi.stubEnv('POLTERGEIST_SIGNUP', 'open');
}
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => resetDbForTests());
let ip = 0;
async function user(email: string) {
  const res = await auth.handler(
    new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', 'x-forwarded-for': `10.2.0.${++ip}` },
      body: JSON.stringify({ email, password: 'a-long-enough-password', name: email.split('@')[0] }),
    }),
  );
  const cookie = (res.headers.get('set-cookie') ?? '').split(';')[0]!;
  return { cookie, id: (await getViewer(new Headers({ cookie })))!.id };
}
const req = (path: string, method: string, cookie: string, workspace: string, body?: unknown) =>
  new Request(`http://127.0.0.1:3000${path}`, {
    method,
    headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-poltergeist': '1', 'content-type': 'application/json', cookie: `${cookie}; ${ws.WORKSPACE_COOKIE}=${workspace}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ id }) });
describe('channels', () => {
  it('are created by owners, read by everyone in the workspace, and named once per workspace', async () => {
    env();
    const owner = await user('chan-owner@example.com');
    const ed = await user('chan-editor@example.com');
    const team = await ws.createWorkspace('Brands', owner.id);
    await ws.addMember(team.id, ed.id, 'editor');
    const body = { name: 'Case Files', purpose: 'from_scratch', styleGuide: 'Calm, factual.', bannedWords: ['viral', 'Viral', 'insane'], outputShapes: ['9:16', '16:9'] };
    expect((await channelsRoute.POST(req('/api/channels', 'POST', ed.cookie, team.id, body))).status).toBe(403);
    const made = await channelsRoute.POST(req('/api/channels', 'POST', owner.cookie, team.id, body));
    expect(made.status).toBe(201);
    const { channel } = (await made.json()) as { channel: { id: string; bannedWords: string[] } };
    expect(channel.bannedWords).toEqual(['Viral', 'insane']); // duplicates by case are merged
    expect((await channelsRoute.POST(req('/api/channels', 'POST', owner.cookie, team.id, body))).status).toBe(409);
    const list = (await (await channelsRoute.GET(req('/api/channels', 'GET', ed.cookie, team.id))).json()) as { channels: { name: string }[]; canEdit: boolean };
    expect(list).toMatchObject({ channels: [{ name: 'Case Files' }], canEdit: false });
    expect((await channelRoute.PATCH(req(`/api/channels/${channel.id}`, 'PATCH', ed.cookie, team.id, { name: 'X' }), params(channel.id))).status).toBe(403);
    expect((await channelRoute.PATCH(req(`/api/channels/${channel.id}`, 'PATCH', owner.cookie, team.id, { purpose: 'mix' }), params(channel.id))).status).toBe(200);
  });
  it('hold séances; a séance cannot join another workspace’s channel; deleting a channel keeps its séances, unsorted', async () => {
    env();
    const a = await user('chan-a@example.com');
    const b = await user('chan-b@example.com');
    const teamA = await ws.createWorkspace('A', a.id);
    const teamB = await ws.createWorkspace('B', b.id);
    const mk = async (cookie: string, team: string, name: string) => ((await (await channelsRoute.POST(req('/api/channels', 'POST', cookie, team, { name }))).json()) as { channel: { id: string } }).channel.id;
    const chA = await mk(a.cookie, teamA.id, 'Lo-fi Nights');
    const chB = await mk(b.cookie, teamB.id, 'Gameplay');
    expect((await chats.POST(req('/api/chats', 'POST', a.cookie, teamA.id, { channelId: chB }))).status).toBe(404);
    const created = await chats.POST(req('/api/chats', 'POST', a.cookie, teamA.id, { channelId: chA }));
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect((await chatRoute.PATCH(req(`/api/chats/${id}`, 'PATCH', a.cookie, teamA.id, { channelId: chB }), params(id))).status).toBe(404);
    const listed = (await (await chats.GET(req('/api/chats', 'GET', a.cookie, teamA.id))).json()) as { chats: { id: string; channelId: string | null }[] };
    expect(listed.chats.find((c) => c.id === id)?.channelId).toBe(chA);
    expect((await channelRoute.DELETE(req(`/api/channels/${chA}`, 'DELETE', a.cookie, teamA.id), params(chA))).status).toBe(200);
    const after = (await (await chats.GET(req('/api/chats', 'GET', a.cookie, teamA.id))).json()) as { chats: { id: string; channelId: string | null }[] };
    expect(after.chats.find((c) => c.id === id)?.channelId).toBeNull();
    // b cannot read or delete a's channel even by id.
    const chA2 = await mk(a.cookie, teamA.id, 'Podcast clips');
    expect((await channelRoute.GET(req(`/api/channels/${chA2}`, 'GET', b.cookie, teamB.id), params(chA2))).status).toBe(404);
    expect((await channelRoute.DELETE(req(`/api/channels/${chA2}`, 'DELETE', b.cookie, teamB.id), params(chA2))).status).toBe(404);
  });
});
