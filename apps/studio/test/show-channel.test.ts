/** show_channel and list_channels: a channel's settings as the agent reads them, scoped to the workspace, and the cards they open. */
import { beforeAll, describe, expect, it } from 'vitest';
import { expectNoSecrets, internalRequest, seedWorkspaces, USERS, WS_A, WS_B } from './show-helpers.ts';
const route = await import('../src/app/api/internal/show/route.ts');
const { getDb } = await import('../src/lib/db/client.ts');
const { channel, channelAccount } = await import('../src/lib/db/schema.ts');
const { cardsFor } = await import('../src/lib/agent/cards.ts');
const CH_A = `ch_${'a'.repeat(20)}`;
const CH_A2 = `ch_${'b'.repeat(20)}`;
const CH_B = `ch_${'c'.repeat(20)}`;
beforeAll(async () => {
  await seedWorkspaces();
  const db = await getDb();
  await db.insert(channel).values([
    { id: CH_A, workspaceId: WS_A, name: 'Case Files', purpose: 'from_scratch', styleGuide: 'Calm, factual. Never say viral.', bannedWords: ['viral'], outputShapes: ['9:16'] },
    { id: CH_A2, workspaceId: WS_A, name: 'Shorts', purpose: 'mix', styleGuide: '', bannedWords: [], outputShapes: ['9:16', '1:1'] },
    { id: CH_B, workspaceId: WS_B, name: 'Elsewhere', purpose: 'mix', styleGuide: 'Secret plans of workspace B', bannedWords: [], outputShapes: ['16:9'] },
  ]);
  await db.insert(channelAccount).values({ channelId: CH_A, platform: 'youtube', accountId: `acct_${'a'.repeat(16)}`, label: 'Case Files on YouTube' });
});
const get = async (who: Parameters<typeof internalRequest>[1], kind: string, q = '') => {
  const r = await route.GET(internalRequest(`/api/internal/show?kind=${kind}${q}`, who));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
describe('show_channel', () => {
  it('shows the séance’s own channel with its style guide, words, shapes, accounts and nothing secret', async () => {
    const { body } = await get({ user: USERS.owner, workspace: WS_A, channel: CH_A }, 'channel');
    expect(body).toMatchObject({ type: 'channel', channel_id: CH_A, name: 'Case Files', purpose: 'from_scratch', banned_words: ['viral'], output_shapes: ['9:16'], is_this_seance: true });
    expect(body.linked_accounts).toEqual([{ platform: 'youtube', account_id: `acct_${'a'.repeat(16)}`, label: 'Case Files on YouTube' }]);
    expect(String(body.style_guide)).toContain('Calm, factual');
    expectNoSecrets({ ...body, style_guide: '' });
  });
  it('finds another channel by name or id, in this workspace only', async () => {
    expect((await get({ user: USERS.owner, workspace: WS_A }, 'channel', '&channel=shorts')).body).toMatchObject({ type: 'channel', channel_id: CH_A2, is_this_seance: false });
    expect((await get({ user: USERS.owner, workspace: WS_A }, 'channel', `&channel=${CH_A2}`)).body).toMatchObject({ channel_id: CH_A2 });
    for (const q of [`&channel=${CH_B}`, '&channel=Elsewhere']) {
      const { body } = await get({ user: USERS.owner, workspace: WS_A }, 'channel', q);
      expect(body.type, q).toBe('no_channel');
      expect(JSON.stringify(body)).not.toContain('Secret plans');
    }
  });
  it('does not reveal a channel through the séance header when it belongs to another workspace', async () => {
    const { body } = await get({ user: USERS.owner, workspace: WS_A, channel: CH_B }, 'channel');
    expect(body.type).toBe('no_channel');
  });
  it('says no channel when the séance is unsorted', async () => {
    expect((await get({ user: USERS.owner, workspace: WS_A }, 'channel')).body).toMatchObject({ type: 'no_channel' });
  });
  it('tells the model only owners can edit, and refuses a stranger', async () => {
    const can = async (user: string) => (await get({ user, workspace: WS_A, channel: CH_A }, 'channel')).body.can_act;
    expect([await can(USERS.viewer), await can(USERS.editor), await can(USERS.publisher), await can(USERS.owner)]).toEqual([false, false, false, true]);
    expect((await get({ user: USERS.outsider, workspace: WS_A, channel: CH_A }, 'channel')).status).toBe(403);
  });
});
describe('list_channels', () => {
  it('lists this workspace’s channels, marks the séance’s, and never another workspace’s', async () => {
    const { body } = await get({ user: USERS.viewer, workspace: WS_A, channel: CH_A2 }, 'channels');
    expect((body.channels as { name: string }[]).map((c) => c.name)).toEqual(['Case Files', 'Shorts']);
    expect(body).toMatchObject({ type: 'channel_list', this_seance: CH_A2, can_act: false });
    expect(JSON.stringify(body)).not.toContain('Elsewhere');
    expectNoSecrets(body);
  });
});
describe('the channel cards', () => {
  const ctx = { router: { call: async () => ({ ok: false as const, error: { code: 'X', message: 'x' } }) }, knownHooks: () => [] };
  it('opens the channel by id, the list for no channel, and nothing for an error', async () => {
    expect(await cardsFor('show_channel', {}, { type: 'channel', channel_id: CH_A }, ctx)).toEqual([{ type: 'data-showCard', id: `show-channel-${CH_A}`, data: { kind: 'channel', channelId: CH_A } }]);
    expect(await cardsFor('show_channel', {}, { type: 'channel', channel_id: '<script>' }, ctx)).toEqual([{ type: 'data-showCard', id: 'show-channel', data: { kind: 'channel', channelId: null } }]);
    expect((await cardsFor('show_channel', {}, { type: 'no_channel' }, ctx))[0]).toMatchObject({ data: { kind: 'channels' } });
    expect((await cardsFor('list_channels', {}, { type: 'channel_list', channels: [] }, ctx))[0]).toMatchObject({ data: { kind: 'channels' } });
    expect(await cardsFor('list_channels', {}, { type: 'error', error: { code: 'X', message: 'x' } }, ctx)).toEqual([]);
  });
});
