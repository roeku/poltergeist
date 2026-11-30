/** prepare_invitation: fills in the form and sends nothing; who may use it; and the card it opens. */
import { beforeAll, describe, expect, it } from 'vitest';
import { internalRequest, seedWorkspaces, USERS, WS_A, WS_B } from './show-helpers.ts';
const route = await import('../src/app/api/internal/show/route.ts');
const { getDb } = await import('../src/lib/db/client.ts');
const { invitation } = await import('../src/lib/db/schema.ts');
const { cardsFor } = await import('../src/lib/agent/cards.ts');
const PERSONAL = 'u-owner';
beforeAll(async () => {
  await seedWorkspaces();
  const db = await getDb();
  const schema = await import('../src/lib/db/schema.ts');
  await db.insert(schema.workspace).values({ id: PERSONAL, name: 'Personal', personal: true }).onConflictDoNothing();
  await db.insert(schema.workspaceMember).values({ workspaceId: PERSONAL, userId: USERS.owner, role: 'owner' }).onConflictDoNothing();
});
const get = async (who: Parameters<typeof internalRequest>[1], q = '') => {
  const r = await route.GET(internalRequest(`/api/internal/show?kind=invite${q}`, who));
  return { status: r.status, body: (await r.json()) as { type: string; can_act: boolean; personal_workspace: boolean; email: string | null; role: string | null; note: string } };
};
describe('/api/internal/show?kind=invite', () => {
  it('returns the filled-in form for an owner of a team workspace, and sends nothing', async () => {
    const db = await getDb();
    const before = (await db.select().from(invitation)).length;
    const { body } = await get({ user: USERS.owner, workspace: WS_A }, '&email=sam%40example.com&role=publisher');
    expect(body).toMatchObject({ type: 'invitation_form', can_act: true, personal_workspace: false, email: 'sam@example.com', role: 'publisher' });
    expect(body.note).toMatch(/Nothing is sent until/);
    expect((await db.select().from(invitation)).length).toBe(before);
  });
  it('drops an email that is not one and a role that does not exist', async () => {
    const { body } = await get({ user: USERS.owner, workspace: WS_A }, '&email=not-an-email&role=root');
    expect(body).toMatchObject({ email: null, role: null });
    expect((await get({ user: USERS.owner, workspace: WS_A }, '&email=a%40b.co%0Abcc%3Ax%40y.z')).body.email).toBeNull();
  });
  it('is a card without a form for everyone but owners, and for personal workspaces', async () => {
    const can = async (user: string) => (await get({ user, workspace: WS_A })).body.can_act;
    expect([await can(USERS.viewer), await can(USERS.editor), await can(USERS.publisher), await can(USERS.owner)]).toEqual([false, false, false, true]);
    expect((await get({ user: USERS.owner, workspace: PERSONAL })).body).toMatchObject({ can_act: false, personal_workspace: true });
  });
  it('is scoped to a workspace the caller belongs to', async () => {
    expect((await get({ user: USERS.outsider, workspace: WS_A })).status).toBe(403);
    expect((await get({ user: USERS.outsider, workspace: WS_B })).body.can_act).toBe(true);
  });
});
describe('the invite card', () => {
  const ctx = { router: { call: async () => ({ ok: false as const, error: { code: 'X', message: 'x' } }) }, knownHooks: () => [] };
  it('prefills from the tool result and nothing else', async () => {
    expect(await cardsFor('prepare_invitation', {}, { type: 'invitation_form', email: 'sam@example.com', role: 'editor' }, ctx)).toEqual([{ type: 'data-showCard', id: 'show-invite', data: { kind: 'invite', email: 'sam@example.com', role: 'editor' } }]);
    expect((await cardsFor('prepare_invitation', {}, { type: 'invitation_form', email: '', role: 'root' }, ctx))[0]).toMatchObject({ data: { email: null, role: null } });
    expect(await cardsFor('prepare_invitation', {}, { type: 'error', error: { code: 'X', message: 'x' } }, ctx)).toEqual([]);
  });
});
