/**
 * Workspaces, roles and invitations (Req 28.1 to 28.3): invite-only sign-up, accepting invitations, role checks on real
 * routes, and two workspaces never seeing each other's chats.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
process.env.BETTER_AUTH_URL = 'http://127.0.0.1:3000';
const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
const { auth } = await import('../src/lib/auth.ts');
const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { getViewer } = await import('../src/lib/viewer.ts');
const { setEmailTransportForTests } = await import('../src/lib/email.ts');
const inv = await import('../src/lib/invitations.ts');
const ws = await import('../src/lib/workspaces.ts');
const chats = await import('../src/app/api/chats/route.ts');
const approvals = await import('../src/app/api/approvals/route.ts');
const invitations = await import('../src/app/api/workspace/invitations/route.ts');
const sent: { to: string; text: string }[] = [];
function env(signup: 'open' | 'invite', owners = '') {
  vi.stubEnv('BETTER_AUTH_SECRET', SECRET);
  vi.stubEnv('DATABASE_URL', 'postgres://unused.example/db');
  vi.stubEnv('POLTERGEIST_SIGNUP', signup);
  vi.stubEnv('POLTERGEIST_OWNER_EMAILS', owners);
}
beforeAll(async () => {
  await getDb();
  setEmailTransportForTests(async (e) => void sent.push({ to: e.to, text: e.text }));
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  setEmailTransportForTests(undefined);
  await resetDbForTests();
});
let ip = 0;
async function signUp(email: string): Promise<Response> {
  return auth.handler(
    new Request('http://127.0.0.1:3000/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:3000', 'x-forwarded-for': `10.1.0.${++ip}` },
      body: JSON.stringify({ email, password: 'a-long-enough-password', name: email.split('@')[0] }),
    }),
  );
}
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0]!;
async function user(email: string) {
  const res = await signUp(email);
  expect(res.status, email).toBe(200);
  const cookie = cookieOf(res);
  const viewer = (await getViewer(new Headers({ cookie })))!;
  return { cookie, id: viewer.id, email };
}
const req = (path: string, method: string, cookie: string, body?: unknown, workspace?: string) =>
  new Request(`http://127.0.0.1:3000${path}`, {
    method,
    headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-poltergeist': '1', 'content-type': 'application/json', cookie: workspace ? `${cookie}; ${ws.WORKSPACE_COOKIE}=${workspace}` : cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe('invite-only sign-up', () => {
  it('refuses an email nobody invited, and admits owner emails and invited ones', async () => {
    env('invite', 'boss@example.com');
    const refused = await signUp('stranger@example.com');
    expect(refused.status).toBe(403);
    expect(await refused.text()).toMatch(/invite-only/);
    const boss = await user('boss@example.com');
    const team = await ws.createWorkspace('Team', boss.id);
    await inv.createInvitation(team.id, 'New.Hire@Example.com', 'editor', boss.id);
    const hire = await user('new.hire@example.com');
    expect(await ws.membership(hire.id, team.id)).toMatchObject({ role: 'editor' });
    expect(await inv.listPending(team.id)).toEqual([]); // used on sign-up
  });
});

describe('the default sign-up mode', () => {
  it('is invite-only wherever sign-in is configured, with no POLTERGEIST_SIGNUP set', async () => {
    vi.stubEnv('BETTER_AUTH_SECRET', SECRET);
    vi.stubEnv('DATABASE_URL', 'postgres://unused.example/db');
    delete process.env.POLTERGEIST_SIGNUP;
    vi.stubEnv('POLTERGEIST_OWNER_EMAILS', '');
    expect(inv.signupMode()).toBe('invite');
    expect((await signUp('default-stranger@example.com')).status).toBe(403);
    const db = await getDb();
    const { sql } = await import('drizzle-orm');
    expect((await db.execute(sql`select 1 from "user" where email = 'default-stranger@example.com'`)).rows).toEqual([]);
  });
});

describe('invitations', () => {
  it('works once, only for its email, and not after it expires', async () => {
    env('open');
    const owner = await user('owner2@example.com');
    const team = await ws.createWorkspace('Agency', owner.id);
    const amy = await user('amy@example.com');
    const ben = await user('ben@example.com');
    const a = await inv.createInvitation(team.id, 'amy@example.com', 'publisher', owner.id);
    expect(await inv.acceptInvitation(a.token, { id: ben.id, email: ben.email })).toMatchObject({ ok: false, code: 'WRONG_EMAIL' });
    expect(await inv.acceptInvitation(a.token, { id: amy.id, email: amy.email })).toEqual({ ok: true, workspaceId: team.id });
    expect(await inv.acceptInvitation(a.token, { id: amy.id, email: amy.email })).toMatchObject({ ok: false, code: 'USED' });
    const old = await inv.createInvitation(team.id, 'ben@example.com', 'viewer', owner.id, Date.now() - 8 * 24 * 3600_000);
    expect(await inv.acceptInvitation(old.token, { id: ben.id, email: ben.email })).toMatchObject({ ok: false, code: 'EXPIRED' });
    expect(await inv.acceptInvitation('x'.repeat(43), { id: ben.id, email: ben.email })).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    // Accepting a lower role never demotes someone.
    const again = await inv.createInvitation(team.id, 'amy@example.com', 'viewer', owner.id);
    await inv.acceptInvitation(again.token, { id: amy.id, email: amy.email });
    expect(await ws.membership(amy.id, team.id)).toMatchObject({ role: 'publisher' });
  });
  it('is sent by email by an owner of a team workspace only', async () => {
    env('open');
    const owner = await user('owner3@example.com');
    const team = await ws.createWorkspace('Studio', owner.id);
    sent.length = 0;
    expect((await invitations.POST(req('/api/workspace/invitations', 'POST', owner.cookie, { email: 'cat@example.com', role: 'editor' }))).status).toBe(409); // personal workspace
    expect((await invitations.POST(req('/api/workspace/invitations', 'POST', owner.cookie, { email: 'cat@example.com', role: 'editor' }, team.id))).status).toBe(201);
    await vi.waitFor(() => expect(sent.map((e) => e.to)).toEqual(['cat@example.com']));
    expect(sent[0]!.text).toMatch(/\/invite\/[A-Za-z0-9_-]{43}/);
    const viewerUser = await user('viewer3@example.com');
    await ws.addMember(team.id, viewerUser.id, 'publisher');
    expect((await invitations.POST(req('/api/workspace/invitations', 'POST', viewerUser.cookie, { email: 'dan@example.com', role: 'editor' }, team.id))).status).toBe(403);
  });
});

describe('where an invited person lands', () => {
  it('starts in the workspace that invited them, and a chosen workspace takes over', async () => {
    env('open');
    const owner = await user('owner9@example.com');
    env('invite');
    const team = await ws.createWorkspace('Agency 2', owner.id);
    await inv.createInvitation(team.id, 'newbie@example.com', 'editor', owner.id);
    const newbie = await user('newbie@example.com');
    const first = (await getViewer(new Headers({ cookie: newbie.cookie })))!;
    expect(first.workspace).toMatchObject({ id: team.id, personal: false, role: 'editor' });
    const own = (await getViewer(new Headers({ cookie: `${newbie.cookie}; ${ws.WORKSPACE_COOKIE}=${newbie.id}` })))!;
    expect(own.workspace).toMatchObject({ id: newbie.id, personal: true });
    env('open');
    const plain = await user('plain@example.com');
    expect((await getViewer(new Headers({ cookie: plain.cookie })))!.workspace.personal).toBe(true);
  });
});
describe('roles and isolation', () => {
  it('lets a viewer read but not write, and only a publisher approve', async () => {
    env('open');
    const owner = await user('owner4@example.com');
    const team = await ws.createWorkspace('Brand', owner.id);
    const vic = await user('vic@example.com');
    const eve = await user('eve.editor@example.com');
    await ws.addMember(team.id, vic.id, 'viewer');
    await ws.addMember(team.id, eve.id, 'editor');
    expect((await chats.GET(req('/api/chats', 'GET', vic.cookie, undefined, team.id))).status).toBe(200);
    expect((await chats.POST(req('/api/chats', 'POST', vic.cookie, {}, team.id))).status).toBe(403);
    expect((await chats.POST(req('/api/chats', 'POST', eve.cookie, {}, team.id))).status).toBe(201);
    const approve = await approvals.POST(req('/api/approvals', 'POST', eve.cookie, { draftId: 'd_0000000000', rev: 1, contentHash: 'x' }, team.id));
    expect(approve.status).toBe(403);
    expect(await approve.text()).toMatch(/publisher/);
  });
  it('keeps two workspaces apart, and ignores a cookie for a workspace the user is not in', async () => {
    env('open');
    const a = await user('alpha@example.com');
    const b = await user('beta@example.com');
    const teamA = await ws.createWorkspace('A', a.id);
    const created = await chats.POST(req('/api/chats', 'POST', a.cookie, {}, teamA.id));
    const { id } = (await created.json()) as { id: string };
    const listA = (await (await chats.GET(req('/api/chats', 'GET', a.cookie, undefined, teamA.id))).json()) as { chats: { id: string }[] };
    expect(listA.chats.map((c) => c.id)).toContain(id);
    // b points the cookie at A's workspace: they are not a member, so they stay in their own.
    const listB = (await (await chats.GET(req('/api/chats', 'GET', b.cookie, undefined, teamA.id))).json()) as { chats: { id: string }[] };
    expect(listB.chats.map((c) => c.id)).not.toContain(id);
    expect((await getViewer(new Headers({ cookie: `${b.cookie}; ${ws.WORKSPACE_COOKIE}=${teamA.id}` })))!.workspace.id).toBe(b.id);
    // a's personal workspace does not show the team's chat either.
    const personal = (await (await chats.GET(req('/api/chats', 'GET', a.cookie))).json()) as { chats: { id: string }[] };
    expect(personal.chats.map((c) => c.id)).not.toContain(id);
  });
  it('always keeps an owner, and a personal workspace keeps only its owner', async () => {
    env('open');
    const o = await user('solo@example.com');
    const team = await ws.createWorkspace('Solo', o.id);
    expect(await ws.setMemberRole(team.id, o.id, 'editor')).toMatchObject({ ok: false, code: 'LAST_OWNER' });
    expect(await ws.removeMember(team.id, o.id)).toMatchObject({ ok: false, code: 'LAST_OWNER' });
    expect(await ws.removeMember(o.id, o.id)).toMatchObject({ ok: false, code: 'PERSONAL' });
    const p = await user('partner@example.com');
    await ws.addMember(team.id, p.id, 'owner');
    expect(await ws.setMemberRole(team.id, o.id, 'editor')).toEqual({ ok: true });
  });
});
