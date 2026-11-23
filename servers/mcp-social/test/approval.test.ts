import { describe, expect, it } from 'vitest';
import { mintApprovalToken } from '@poltergeist/shared';
import { approveWithToken } from '../src/approval.ts';
import { editDraft, requireDraft } from '../src/domain/drafts.ts';
import { APPROVAL_KEY, makeFixture } from './helpers.ts';
import { randomBytes } from 'node:crypto';

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return 'NO_ERROR';
};

describe('approval tokens', () => {
  it('approves a draft and writes a user audit row', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    const a = approveWithToken(f.ctx.db, APPROVAL_KEY, f.approvalToken(d));
    expect(a.state).toBe('APPROVED');
    expect(f.ctx.db.prepare("SELECT actor FROM draft_audit WHERE event='approve'").get()).toEqual({ actor: 'user' });
  });

  it('rejects replay of the same token', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    const t = f.approvalToken(d);
    approveWithToken(f.ctx.db, APPROVAL_KEY, t);
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, t))).toBe('APPROVAL_INVALID');
  });

  it('rejects tampered payloads and the wrong key', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    const t = f.approvalToken(d);
    const [p, s] = t.split('.') as [string, string];
    const forged = JSON.parse(Buffer.from(p, 'base64url').toString());
    forged.draft = 'd_ffffffffff';
    const tampered = `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${s}`;
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, tampered))).toBe('APPROVAL_INVALID');
    expect(code(() => approveWithToken(f.ctx.db, randomBytes(32).toString('base64'), t))).toBe('APPROVAL_INVALID');
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, 'garbage'))).toBe('APPROVAL_INVALID');
    expect(requireDraft(f.ctx.db, d.id).state).toBe('PENDING_APPROVAL');
  });

  it('rejects an expired token', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    const t = f.approvalToken(d, {}, Date.now() - 11 * 60 * 1000);
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, t))).toBe('APPROVAL_INVALID');
  });

  it('returns STALE_APPROVAL when the draft changed after the card was shown', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    const t = f.approvalToken(d);
    editDraft(f.ctx.db, d.id, { caption: 'changed' }, f.ctx.limits, 'agent');
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, t))).toBe('STALE_APPROVAL');
    expect(requireDraft(f.ctx.db, d.id).state).toBe('PENDING_APPROVAL');
  });

  it('rejects a token whose hash does not match, even with a valid signature', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, f.approvalToken(d, { h: 'deadbeef' })))).toBe('STALE_APPROVAL');
  });

  it('rejects a token for an unknown draft', async () => {
    const f = await makeFixture();
    const t = mintApprovalToken(APPROVAL_KEY, { draft: 'd_0000000000', rev: 1, h: 'x' }).token;
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, t))).toBe('NOT_FOUND');
  });

  it('refuses everything when no approval key is configured (agent role)', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    expect(code(() => approveWithToken(f.ctx.db, undefined, f.approvalToken(d)))).toBe('APPROVAL_INVALID');
    expect(f.ctx.approvalKey).toBeUndefined();
  });

  it('does not consume the token when approving an already approved draft fails', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    approveWithToken(f.ctx.db, APPROVAL_KEY, f.approvalToken(d));
    const second = f.approvalToken(requireDraft(f.ctx.db, d.id));
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, second))).toBe('INVALID_TRANSITION');
    expect(f.ctx.db.prepare('SELECT COUNT(*) AS n FROM used_tokens').get()).toEqual({ n: 1 });
  });
  it('binds the token to the approving user', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    const forBob = mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash, sub: 'bob' }).token;
    // A token minted for bob is refused when the request runs as another user, and is not consumed.
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, forBob, Date.now(), 'local'))).toBe('APPROVAL_INVALID');
    expect(code(() => approveWithToken(f.ctx.db, APPROVAL_KEY, forBob, Date.now(), 'alice'))).toBe('APPROVAL_INVALID');
    expect(f.ctx.db.prepare('SELECT COUNT(*) AS n FROM used_tokens').get()).toEqual({ n: 0 });
    expect(approveWithToken(f.ctx.db, APPROVAL_KEY, forBob, Date.now(), 'bob').state).toBe('APPROVED');
  });
  it('refuses to mint a token for an invalid user id', () => {
    expect(() => mintApprovalToken(APPROVAL_KEY, { draft: 'd', rev: 1, h: 'x', sub: '../bob' })).toThrow();
  });
});
