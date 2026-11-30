/** show_schedule: what goes out when, as the agent reads it, per workspace, and the card it opens. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { expectNoSecrets, internalRequest, seedWorkspaces, USERS, WS_A, WS_B } from './show-helpers.ts';
vi.mock('../src/lib/hosted/mcp.ts', () => ({
  callerFor: (target: string) => ({
    call: async (_s: string, _t: string, args: Record<string, unknown>) => ({
      ok: true as const,
      data: { draft: { id: args.draft_id, platform: 'youtube', title: `Title in ${target}`, caption: `Caption in ${target}`, account: { id: `acct_${'a'.repeat(16)}`, handle: `${target} channel` } } },
    }),
  }),
}));
const { getDb } = await import('../src/lib/db/client.ts');
const { scheduledPost } = await import('../src/lib/db/schema.ts');
const route = await import('../src/app/api/internal/show/route.ts');
const { cardsFor } = await import('../src/lib/agent/cards.ts');
const hour = (n: number) => new Date(Date.now() + n * 3600_000);
beforeAll(async () => {
  await seedWorkspaces();
  const db = await getDb();
  await db.insert(scheduledPost).values([
    { id: `sch_${'1'.repeat(16)}`, workspaceId: WS_A, draftId: 'd_0000000001', platform: 'youtube', rev: 1, contentHash: 'h', publishAt: hour(3) },
    { id: `sch_${'2'.repeat(16)}`, workspaceId: WS_A, draftId: 'd_0000000002', platform: 'youtube', rev: 1, contentHash: 'h', publishAt: hour(1), state: 'failed', lastError: 'The platform said no. access_token=abc123secretvalue' },
    { id: `sch_${'3'.repeat(16)}`, workspaceId: WS_B, draftId: 'd_0000000003', platform: 'youtube', rev: 1, contentHash: 'h', publishAt: hour(2) },
  ]);
});
const get = (who: Parameters<typeof internalRequest>[1]) => route.GET(internalRequest('/api/internal/show?kind=schedule', who));
describe('/api/internal/show?kind=schedule', () => {
  it('lists this workspace’s posts by time and nothing of another workspace', async () => {
    const body = (await (await get({ user: USERS.owner, workspace: WS_A })).json()) as { type: string; count: number; items: { draft_id: string; text: string; state: string }[] };
    expect(body.type).toBe('schedule');
    expect(body.items.map((i) => i.draft_id)).toEqual(['d_0000000002', 'd_0000000001']);
    expect(body.items.every((i) => i.text.includes('wsA'))).toBe(true);
    expect(JSON.stringify(body)).not.toContain('d_0000000003');
    const theirs = (await (await get({ user: USERS.outsider, workspace: WS_B })).json()) as { items: { draft_id: string }[] };
    expect(theirs.items.map((i) => i.draft_id)).toEqual(['d_0000000003']);
  });
  it('refuses someone who is not in the workspace', async () => {
    expect((await get({ user: USERS.outsider, workspace: WS_A })).status).toBe(403);
  });
  it('says viewers and editors cannot change anything, publishers and owners can', async () => {
    const can = async (user: string) => ((await (await get({ user, workspace: WS_A })).json()) as { can_act: boolean }).can_act;
    expect([await can(USERS.viewer), await can(USERS.editor), await can(USERS.publisher), await can(USERS.owner)]).toEqual([false, false, true, true]);
  });
  it('redacts credentials a platform error may carry', async () => {
    const body = await (await get({ user: USERS.owner, workspace: WS_A })).json();
    expect(JSON.stringify(body)).not.toContain('abc123secretvalue');
    expectNoSecrets({ ...(body as { items: object[] }), items: [] });
  });
});
describe('the schedule card', () => {
  it('opens from the tool result', async () => {
    const ctx = { router: { call: async () => ({ ok: false as const, error: { code: 'X', message: 'x' } }) }, knownHooks: () => [] };
    expect(await cardsFor('show_schedule', {}, { type: 'schedule', count: 1, items: [] }, ctx)).toEqual([{ type: 'data-showCard', id: 'show-schedule', data: { kind: 'schedule' } }]);
  });
});
