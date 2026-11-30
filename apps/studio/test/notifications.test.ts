/** Email notifications: who gets what, once, opt-outs, and workspace separation. */
import { beforeEach, describe, expect, it } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
const { getDb } = await import('../src/lib/db/client.ts');
const { notificationOptout, notificationSent, scheduledPost, user, workspace, workspaceMember } = await import('../src/lib/db/schema.ts');
const n = await import('../src/lib/notifications.ts');
import type { Email } from '../src/lib/email.ts';

const ACCT = 'acct_' + 'a'.repeat(16);
let drafts: Record<string, unknown[]> = {};
let accounts: Record<string, { id: string; handle: string; state: string }[]> = {};
const callerFor = (ws: string) => ({
  call: async (_s: string, tool: string) => {
    if (tool === 'list_drafts') return { ok: true as const, data: { drafts: drafts[ws] ?? [] } };
    if (tool === 'setup_status') return { ok: true as const, data: { platforms: [{ platform: 'youtube', accounts: accounts[ws] ?? [] }] } };
    return { ok: false as const, error: { code: 'NOT_FOUND', message: 'x', server: 's' } };
  },
});
const run = async () => {
  const sent: Email[] = [];
  await n.runNotifications({ callerFor, send: async (e) => void sent.push(e), now: new Date('2026-12-01T10:00:00Z'), studio: 'https://studio.test' });
  return sent;
};
// Made seven hours before the run: old enough to be mailed (the default wait is six hours).
const d = (id: string, title = 'A title', createdAt = '2026-12-01T03:00:00Z') => ({ id, platform: 'youtube', title, caption: 'cap', created_at: createdAt });

beforeEach(async () => {
  const db = await getDb();
  for (const t of [notificationSent, notificationOptout, scheduledPost, workspaceMember]) await db.delete(t);
  await db.insert(user).values([
    { id: 'own', name: 'Owner', email: 'own@x.test', emailVerified: true },
    { id: 'pub', name: 'Pub', email: 'pub@x.test', emailVerified: true },
    { id: 'ed', name: 'Editor', email: 'ed@x.test', emailVerified: true },
    { id: 'unv', name: 'Unverified', email: 'unv@x.test', emailVerified: false },
    { id: 'other', name: 'Other', email: 'other@x.test', emailVerified: true },
  ]).onConflictDoNothing();
  await db.insert(workspace).values([{ id: 'wsA', name: 'Alpha' }, { id: 'wsB', name: 'Beta' }]).onConflictDoNothing();
  await db.insert(workspaceMember).values([
    { workspaceId: 'wsA', userId: 'own', role: 'owner' },
    { workspaceId: 'wsA', userId: 'pub', role: 'publisher' },
    { workspaceId: 'wsA', userId: 'ed', role: 'editor' },
    { workspaceId: 'wsA', userId: 'unv', role: 'owner' },
    { workspaceId: 'wsB', userId: 'other', role: 'owner' },
  ]);
  drafts = {};
  accounts = {};
});

describe('runNotifications', () => {
  it('mails new waiting drafts once, only to verified members who can approve, in their own workspace', async () => {
    drafts.wsA = [d('d_0000000001', 'First'), d('d_0000000002', 'Second')];
    const first = await run();
    expect(first.map((e) => e.to).sort()).toEqual(['own@x.test', 'pub@x.test']);
    expect(first[0]!.subject).toBe('Poltergeist: 2 drafts waiting for approval in Alpha');
    expect(first[0]!.text).toContain('https://studio.test/?show=review');
    expect(await run()).toEqual([]);
    drafts.wsA.push(d('d_0000000003', 'Third'));
    const next = await run();
    expect(next).toHaveLength(2);
    expect(next[0]!.text).toContain('Third');
    expect(next[0]!.text).not.toContain('First');
  });
  it('does not mail a draft that was made minutes ago, and mails it once it has waited six hours', async () => {
    drafts.wsA = [d('d_0000000009', 'Fresh', '2026-12-01T09:50:00Z')];
    expect(await run()).toEqual([]);
    const sent: Email[] = [];
    await n.runNotifications({ callerFor, send: async (e) => void sent.push(e), now: new Date('2026-12-01T16:00:00Z'), studio: 'https://studio.test' });
    expect(sent.map((e) => e.to).sort()).toEqual(['own@x.test', 'pub@x.test']);
    expect(sent[0]!.text).toContain('Fresh');
  });
  it('honours each user opt-out for that kind only', async () => {
    await n.setNotify('pub', 'draft_waiting', false);
    expect(await n.notifyPrefs('pub')).toEqual({ draft_waiting: false, schedule_failed: true, account_reconnect: true });
    drafts.wsA = [d('d_0000000001')];
    expect((await run()).map((e) => e.to)).toEqual(['own@x.test']);
    await n.setNotify('pub', 'draft_waiting', true);
    expect((await n.notifyPrefs('pub')).draft_waiting).toBe(true);
  });
  it('mails a failed scheduled post to who scheduled it and the owners', async () => {
    const db = await getDb();
    await db.insert(scheduledPost).values({ id: 'sch_' + '1'.repeat(16), workspaceId: 'wsA', draftId: 'd_0000000001', platform: 'tiktok', rev: 1, contentHash: 'h', publishAt: new Date('2026-12-01T09:00:00Z'), state: 'failed', lastError: 'The account needs to be connected again.', createdBy: 'ed' });
    const sent = await run();
    expect(sent.map((e) => e.to).sort()).toEqual(['ed@x.test', 'own@x.test']);
    expect(sent[0]!.text).toContain('The account needs to be connected again.');
    expect(await run()).toEqual([]);
  });
  it('mails owners about a broken account once, and again if it breaks after being fixed', async () => {
    accounts.wsA = [{ id: ACCT, handle: 'My channel', state: 'NEEDS_REAUTH' }];
    expect((await run()).map((e) => e.to)).toEqual(['own@x.test']);
    expect(await run()).toEqual([]);
    accounts.wsA = [{ id: ACCT, handle: 'My channel', state: 'connected' }];
    expect(await run()).toEqual([]);
    accounts.wsA = [{ id: ACCT, handle: 'My channel', state: 'NEEDS_REAUTH' }];
    expect(await run()).toHaveLength(1);
  });
  it('keeps workspaces apart and puts no secret in a mail', async () => {
    drafts.wsB = [d('d_0000000009', 'Beta draft')];
    const sent = await run();
    expect(sent.map((e) => e.to)).toEqual(['other@x.test']);
    expect(sent[0]!.subject).toContain('Beta');
    expect(sent[0]!.text).not.toMatch(/token|secret|bearer/i);
  });
});
