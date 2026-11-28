/** Review queue: lists what waits for approval with its channels, oldest first, per workspace, and offers no bulk approval. */
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
const { getDb } = await import('../src/lib/db/client.ts');
const { channel, channelAccount, user, workspace } = await import('../src/lib/db/schema.ts');
const { reviewQueue } = await import('../src/lib/review.ts');

const CH1 = `ch_${'1'.repeat(20)}`;
const CH2 = `ch_${'2'.repeat(20)}`;
const CH3 = `ch_${'3'.repeat(20)}`;
const ACCT_IG = 'acct_' + 'a'.repeat(16);
const ACCT_YT = 'acct_' + 'b'.repeat(16);

const draft = (n: number, over: Record<string, unknown> = {}) => ({
  id: `d_${String(n).padStart(10, '0')}`, platform: 'youtube', account_id: 'UC1', account: { id: ACCT_YT, handle: 'My channel', state: 'connected' },
  caption: `Caption ${n}`, hashtags: [], title: `Title ${n}`, privacy: 'private', tiktok: null, meta: null, state: 'PENDING_APPROVAL', rev: 1, content_hash: 'h',
  clip_id: 'c', clip_path: '/x/clips/clip_1.mp4', char_count: 5, char_limit: 5000, simulated: false, warnings: [], created_at: `2026-12-0${n}T10:00:00.000Z`, updated_at: '', ...over,
});
const caller = (drafts: unknown[], calls: unknown[][] = []) => ({
  call: async (server: string, tool: string, args: Record<string, unknown>) => {
    calls.push([server, tool, args]);
    return { ok: true as const, data: { type: 'draft_list', drafts } };
  },
});

beforeEach(async () => {
  const db = await getDb();
  await db.delete(channel);
  await db.insert(user).values({ id: 'u1', name: 'U', email: 'u1@x.test' }).onConflictDoNothing();
  await db.insert(workspace).values([{ id: 'wsA', name: 'A' }, { id: 'wsB', name: 'B' }]).onConflictDoNothing();
  await db.insert(channel).values([{ id: CH1, workspaceId: 'wsA', name: 'Case Files' }, { id: CH2, workspaceId: 'wsA', name: 'Shorts' }, { id: CH3, workspaceId: 'wsB', name: 'Elsewhere' }]);
  await db.insert(channelAccount).values([
    { channelId: CH1, platform: 'youtube', accountId: ACCT_YT, label: '' },
    { channelId: CH2, platform: 'youtube', accountId: ACCT_YT, label: '' },
    { channelId: CH2, platform: 'instagram', accountId: ACCT_IG, label: '' },
    { channelId: CH3, platform: 'youtube', accountId: ACCT_YT, label: '' },
  ]);
});

describe('reviewQueue', () => {
  it('asks only for drafts waiting for approval and lists them oldest first', async () => {
    const calls: unknown[][] = [];
    const r = await reviewQueue(caller([draft(3), draft(1), draft(2)], calls), 'wsA');
    expect(calls).toEqual([['social', 'list_drafts', { state: 'PENDING_APPROVAL', limit: 100 }]]);
    expect(r.ok && r.items.map((i) => i.draft.title)).toEqual(['Title 1', 'Title 2', 'Title 3']);
  });
  it('shows the channels that use the draft account, from this workspace only', async () => {
    const r = await reviewQueue(caller([draft(1), draft(2, { account: { id: ACCT_IG, handle: '@ig', state: 'connected' }, platform: 'instagram', account_id: '1789' }), draft(3, { account: null })]), 'wsA');
    expect(r.ok && r.items.map((i) => i.channels.map((c) => c.name).sort())).toEqual([['Case Files', 'Shorts'], ['Shorts'], []]);
    const other = await reviewQueue(caller([draft(1)]), 'wsB');
    expect(other.ok && other.items[0]!.channels).toEqual([{ id: CH3, name: 'Elsewhere' }]);
  });
  it('carries the account state so a draft that cannot be posted is flagged', async () => {
    const r = await reviewQueue(caller([draft(1, { account: { id: ACCT_YT, handle: 'x', state: 'NEEDS_REAUTH' } })]), 'wsA');
    expect(r.ok && r.items[0]!.account?.state).toBe('NEEDS_REAUTH');
  });
  it('skips what is not a draft, flags a full page, and passes on a server that is down', async () => {
    const r = await reviewQueue(caller([draft(1), { id: 'nope' }, { ...draft(2), platform: 'myspace' }]), 'wsA');
    expect(r.ok && r.items).toHaveLength(1);
    const full = await reviewQueue(caller(Array.from({ length: 100 }, (_, i) => draft(i % 9 + 1, { id: `d_${String(i).padStart(10, '0')}` }))), 'wsA');
    expect(full.ok && full.truncated).toBe(true);
    const down = await reviewQueue({ call: async () => ({ ok: false as const, error: { code: 'SERVER_UNAVAILABLE', message: 'down', server: 'social' } }) }, 'wsA');
    expect(down).toMatchObject({ ok: false, code: 'SERVER_UNAVAILABLE' });
  });
});

describe('no bulk approval', () => {
  it('has no route, button or tool that approves more than one draft', () => {
    const src = resolve(import.meta.dirname, '../src');
    const files = [join(src, 'components/review/ReviewView.tsx'), join(src, 'app/api/review/route.ts'), join(src, 'lib/review.ts')];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/approve[-_ ]?all|approve_draft|approveAll/i);
    }
    const routes = readdirSync(join(src, 'app/api/review'));
    expect(routes).toEqual(['route.ts']);
  });
});
