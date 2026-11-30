/** show_formats: the formats and whether each is on for the channel, scoped to the workspace, and the card it opens. */
import { beforeAll, describe, expect, it } from 'vitest';
import { expectNoSecrets, internalRequest, seedWorkspaces, USERS, WS_A, WS_B } from './show-helpers.ts';
const route = await import('../src/app/api/internal/show/route.ts');
const { getDb } = await import('../src/lib/db/client.ts');
const { channel } = await import('../src/lib/db/schema.ts');
const fmts = await import('../src/lib/formats.ts');
const { cardsFor } = await import('../src/lib/agent/cards.ts');
const CH_A = `ch_${'a'.repeat(20)}`;
const CH_B = `ch_${'c'.repeat(20)}`;
beforeAll(async () => {
  await seedWorkspaces();
  const db = await getDb();
  await db.insert(channel).values([
    { id: CH_A, workspaceId: WS_A, name: 'Case Files', purpose: 'mix', styleGuide: '', bannedWords: [], outputShapes: ['9:16'] },
    { id: CH_B, workspaceId: WS_B, name: 'Elsewhere', purpose: 'mix', styleGuide: '', bannedWords: [], outputShapes: ['9:16'] },
  ]);
  const made = await fmts.createFormat(WS_A, { name: 'Talking head', instructions: 'SECRET-INSTRUCTIONS-OF-A', aspect: '9:16', minLengthS: 15, maxLengthS: 60, captions: true, template: null }, USERS.owner);
  if (!made.ok) throw new Error(made.message);
  await fmts.setFormatChannels(WS_A, made.format.id, [CH_A]);
  await fmts.createFormat(WS_B, { name: 'Only in B', instructions: 'x', aspect: '16:9', minLengthS: 15, maxLengthS: 60, captions: false, template: null }, USERS.outsider);
});
const get = async (who: Parameters<typeof internalRequest>[1], q = '') => {
  const r = await route.GET(internalRequest(`/api/internal/show?kind=formats${q}`, who));
  return { status: r.status, body: (await r.json()) as { type: string; can_act: boolean; channel: { channel_id: string } | null; channel_not_found: boolean; formats: { name: string; on_for_channel: boolean | null; used_by: string[]; skill: string }[] } };
};
describe('/api/internal/show?kind=formats', () => {
  it('says which formats are on for the séance’s channel', async () => {
    const { body } = await get({ user: USERS.owner, workspace: WS_A, channel: CH_A });
    expect(body.type).toBe('formats');
    expect(body.channel?.channel_id).toBe(CH_A);
    const mine = body.formats.find((f) => f.name === 'Talking head')!;
    expect(mine).toMatchObject({ on_for_channel: true, used_by: ['Case Files'], skill: 'format_talking-head' });
    expect(body.formats.filter((f) => f.on_for_channel).map((f) => f.name)).toEqual(['Talking head']);
  });
  it('gives null for “on” when there is no channel, and flags a name it cannot find', async () => {
    const none = (await get({ user: USERS.owner, workspace: WS_A })).body;
    expect(none.channel).toBeNull();
    expect(none.formats.every((f) => f.on_for_channel === null)).toBe(true);
    expect((await get({ user: USERS.owner, workspace: WS_A }, '&channel=Nope')).body.channel_not_found).toBe(true);
  });
  it('shows only this workspace’s formats and channels, and never instructions', async () => {
    const { body } = await get({ user: USERS.owner, workspace: WS_A, channel: CH_B });
    expect(body.channel).toBeNull(); // another workspace's channel is not found
    expect(body.formats.map((f) => f.name)).not.toContain('Only in B');
    expect(JSON.stringify(body)).not.toContain('SECRET-INSTRUCTIONS');
    expectNoSecrets(body);
    expect((await get({ user: USERS.outsider, workspace: WS_B })).body.formats.map((f) => f.name)).toContain('Only in B');
    expect((await get({ user: USERS.outsider, workspace: WS_A })).status).toBe(403);
  });
  it('tells the model only owners can switch formats', async () => {
    const can = async (user: string) => (await get({ user, workspace: WS_A })).body.can_act;
    expect([await can(USERS.viewer), await can(USERS.editor), await can(USERS.publisher), await can(USERS.owner)]).toEqual([false, false, false, true]);
  });
});
describe('the formats card', () => {
  const ctx = { router: { call: async () => ({ ok: false as const, error: { code: 'X', message: 'x' } }) }, knownHooks: () => [] };
  it('opens for the channel the tool resolved', async () => {
    expect(await cardsFor('show_formats', {}, { type: 'formats', channel: { channel_id: CH_A } }, ctx)).toEqual([{ type: 'data-showCard', id: `show-formats-${CH_A}`, data: { kind: 'formats', channelId: CH_A } }]);
    expect((await cardsFor('show_formats', {}, { type: 'formats', channel: null }, ctx))[0]).toMatchObject({ data: { kind: 'formats', channelId: null } });
    expect(await cardsFor('show_formats', {}, { type: 'error', error: { code: 'X', message: 'x' } }, ctx)).toEqual([]);
  });
});
