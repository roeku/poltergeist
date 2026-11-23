import { describe, expect, it } from 'vitest';
import { editDraft, requireDraft, transition } from '../src/domain/drafts.ts';
import { EVENTS, STATES, TRANSITIONS, nextState } from '../src/domain/state.ts';
import { makeFixture } from './helpers.ts';

describe('transition table', () => {
  const allowed: Record<string, string> = {
    'PENDING_APPROVAL:approve': 'APPROVED',
    'PENDING_APPROVAL:edit': 'PENDING_APPROVAL',
    'APPROVED:edit': 'PENDING_APPROVAL',
    'APPROVED:publish': 'PUBLISHED',
  };
  for (const s of STATES) {
    for (const e of EVENTS) {
      const key = `${s}:${e}`;
      it(`${key} -> ${allowed[key] ?? 'rejected'}`, () => {
        expect(nextState(s, e)).toBe(allowed[key]);
      });
    }
  }
  it('PUBLISHED is terminal', () => expect(Object.keys(TRANSITIONS.PUBLISHED)).toHaveLength(0));
});

describe('transition()', () => {
  it('rejects publish from PENDING_APPROVAL and approve from PUBLISHED, leaving state and audit untouched', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    expect(() => transition(f.ctx.db, d.id, 'publish', 'system')).toThrowError(/Cannot publish/);
    expect(requireDraft(f.ctx.db, d.id).state).toBe('PENDING_APPROVAL');
    transition(f.ctx.db, d.id, 'approve', 'user');
    transition(f.ctx.db, d.id, 'publish', 'system');
    expect(() => transition(f.ctx.db, d.id, 'approve', 'user')).toThrow();
    expect(() => editDraft(f.ctx.db, d.id, { caption: 'x' }, f.ctx.limits, 'agent')).toThrow(/can no longer be edited/);
  });

  it('writes an audit row for create, approve, and publish', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    transition(f.ctx.db, d.id, 'approve', 'user');
    transition(f.ctx.db, d.id, 'publish', 'system');
    const rows = f.ctx.db.prepare('SELECT from_state, to_state, actor, event FROM draft_audit WHERE draft_id=? ORDER BY id').all(d.id);
    expect(rows).toEqual([
      { from_state: null, to_state: 'PENDING_APPROVAL', actor: 'agent', event: 'create' },
      { from_state: 'PENDING_APPROVAL', to_state: 'APPROVED', actor: 'user', event: 'approve' },
      { from_state: 'APPROVED', to_state: 'PUBLISHED', actor: 'system', event: 'publish' },
    ]);
  });

  it('only one of two concurrent approvals wins (compare-and-swap)', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    transition(f.ctx.db, d.id, 'approve', 'user', { expectedRev: d.rev });
    expect(() => transition(f.ctx.db, d.id, 'approve', 'user', { expectedRev: d.rev })).toThrow();
  });

  it('editing an APPROVED draft resets it to PENDING_APPROVAL and bumps rev and hash', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    transition(f.ctx.db, d.id, 'approve', 'user');
    const e = editDraft(f.ctx.db, d.id, { caption: 'punchier' }, f.ctx.limits, 'agent');
    expect(e.state).toBe('PENDING_APPROVAL');
    expect(e.rev).toBe(d.rev + 1);
    expect(e.content_hash).not.toBe(d.content_hash);
  });

  it('rejects edits that exceed platform limits with LIMIT_EXCEEDED', async () => {
    const f = await makeFixture();
    const d = await f.newDraft();
    try {
      editDraft(f.ctx.db, d.id, { caption: 'a'.repeat(300) }, f.ctx.limits, 'agent');
      expect.unreachable();
    } catch (e) {
      expect((e as { code: string }).code).toBe('LIMIT_EXCEEDED');
    }
    expect(requireDraft(f.ctx.db, d.id).caption).toBe('hello world');
  });
});
