import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { approveWithToken } from '../src/approval.ts';
import { requireDraft } from '../src/domain/drafts.ts';
import { PublishFailure } from '../src/platforms/types.ts';
import { DAILY_POST_LIMITS, publishDraft } from '../src/publish.ts';
import { APPROVAL_KEY, makeFixture, type Fixture } from './helpers.ts';

const tool = { signal: new AbortController().signal, progress: async () => {} };
const approve = (f: Fixture, d: Awaited<ReturnType<Fixture['newDraft']>>) => approveWithToken(f.ctx.db, APPROVAL_KEY, f.approvalToken(d));
const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
  return 'NO_ERROR';
};

describe('publish_draft', () => {
  it('never contacts the platform for an unapproved draft', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    expect(await codeOf(publishDraft(f.ctx, d.id, tool))).toBe('NOT_APPROVED');
    expect(f.mock.calls).toBe(0);
  });

  it('never contacts the platform after an edit resets approval', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    const { editDraft } = await import('../src/domain/drafts.ts');
    editDraft(f.ctx.db, d.id, { caption: 'new' }, f.ctx.limits, 'agent');
    expect(await codeOf(publishDraft(f.ctx, d.id, tool))).toBe('NOT_APPROVED');
    expect(f.mock.calls).toBe(0);
  });

  it("holds a post back when the account reached its platform's daily limit (Req 29.5)", async () => {
    const f = makeFixture();
    DAILY_POST_LIMITS.x = 2;
    try {
      for (const caption of ['one', 'two']) {
        const d = await f.newDraft({ caption });
        approve(f, d);
        await publishDraft(f.ctx, d.id, tool);
      }
      const third = await f.newDraft({ caption: 'three' });
      approve(f, third);
      let err: { code?: string; details?: { retry_after_s?: number } } = {};
      try {
        await publishDraft(f.ctx, third.id, tool);
      } catch (e) {
        err = e as typeof err;
      }
      expect(err.code).toBe('RATE_LIMITED');
      expect(err.details?.retry_after_s).toBeGreaterThan(23 * 3600);
      expect(requireDraft(f.ctx.db, third.id).state).toBe('APPROVED'); // still approved, publishes later
    } finally {
      delete DAILY_POST_LIMITS.x;
    }
  });
  it('publishes an approved draft once and is idempotent afterwards', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    const a = await publishDraft(f.ctx, d.id, tool);
    const b = await publishDraft(f.ctx, d.id, tool);
    expect(a.alreadyPublished).toBe(false);
    expect(b.alreadyPublished).toBe(true);
    expect(b.post.platformPostId).toBe(a.post.platformPostId);
    expect(f.mock.calls).toBe(1);
    expect(requireDraft(f.ctx.db, d.id).state).toBe('PUBLISHED');
    expect(f.ctx.db.prepare('SELECT COUNT(*) AS n FROM posts').get()).toEqual({ n: 1 });
  });

  it('keeps the draft APPROVED on platform failure, audits it, and retries without a new approval', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    f.mock.onPublish = async () => {
      throw new PublishFailure('platform', 'invalid_media', 'bad');
    };
    expect(await codeOf(publishDraft(f.ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    expect(requireDraft(f.ctx.db, d.id).state).toBe('APPROVED');
    expect(f.ctx.db.prepare("SELECT event FROM draft_audit WHERE event='publish_failed'").all()).toHaveLength(1);
    f.mock.onPublish = async () => ({ platformPostId: 'ok', url: 'https://x.test/ok', dryRun: false });
    expect((await publishDraft(f.ctx, d.id, tool)).post.platformPostId).toBe('ok');
  });

  it('maps rate limits and auth failures', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    f.mock.onPublish = async () => {
      throw new PublishFailure('rate_limited', 'x', 'slow down', 30);
    };
    try {
      await publishDraft(f.ctx, d.id, tool);
    } catch (e) {
      expect((e as { code: string; details: { retry_after_s: number } }).code).toBe('RATE_LIMITED');
      expect((e as { details: { retry_after_s: number } }).details.retry_after_s).toBe(30);
    }
    f.mock.onPublish = async () => {
      throw new PublishFailure('auth', 'expired', 'nope');
    };
    expect(await codeOf(publishDraft(f.ctx, d.id, tool))).toBe('AUTH_REQUIRED');
  });

  it('fails with FILE_NOT_FOUND when the clip is gone, without contacting the platform', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    const { rmSync } = await import('node:fs');
    rmSync(f.clip);
    expect(await codeOf(publishDraft(f.ctx, d.id, tool))).toBe('FILE_NOT_FOUND');
    expect(f.mock.calls).toBe(0);
  });

  it('fails when the clip changed since the draft was made', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    writeFileSync(f.clip, 'different bytes');
    expect(await codeOf(publishDraft(f.ctx, d.id, tool))).toBe('FILE_NOT_FOUND');
    expect(f.mock.calls).toBe(0);
  });

  it('refuses a second publish while a lease is active', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    let release!: () => void;
    f.mock.onPublish = () => new Promise((r) => (release = () => r({ platformPostId: 'p', url: 'https://x.test/p', dryRun: false })));
    const first = publishDraft(f.ctx, d.id, tool);
    await new Promise((r) => setTimeout(r, 50));
    expect(await codeOf(publishDraft(f.ctx, d.id, tool))).toBe('PLATFORM_ERROR');
    release();
    await first;
    expect(f.mock.calls).toBe(1);
  });

  it('after a crash, reconciles with the platform instead of posting twice', async () => {
    let now = 1_000_000;
    const f = makeFixture({ now: () => now });
    const d = await f.newDraft();
    approve(f, d);
    f.mock.onPublish = async (_d, c) => {
      c.save({ media_id: 'm1' });
      throw new Error('process died');
    };
    await codeOf(publishDraft(f.ctx, d.id, tool));
    // leave an expired "running" attempt behind, as after a crash
    f.ctx.db.prepare("UPDATE publish_attempts SET status='running', lease_until=?").run(now - 1);
    now += 60_000;
    f.mock.onReconcile = async (cp) => (cp.media_id === 'm1' ? { platformPostId: 'already', url: 'https://x.test/already', dryRun: false } : null);
    const r = await publishDraft(f.ctx, d.id, tool);
    expect(r.post.platformPostId).toBe('already');
    expect(f.mock.calls).toBe(1); // no second publish call
  });

  it('records the post even if the draft was edited during upload, and never re-posts', async () => {
    const f = makeFixture();
    const d = await f.newDraft();
    approve(f, d);
    const { editDraft } = await import('../src/domain/drafts.ts');
    f.mock.onPublish = async () => {
      editDraft(f.ctx.db, d.id, { caption: 'edited mid-flight' }, f.ctx.limits, 'agent');
      return { platformPostId: 'mid', url: 'https://x.test/mid', dryRun: false };
    };
    const r = await publishDraft(f.ctx, d.id, tool);
    expect(r.post.platformPostId).toBe('mid');
    expect((await publishDraft(f.ctx, d.id, tool)).alreadyPublished).toBe(true);
    expect(f.mock.calls).toBe(1);
  });

  it('dry-run publishing is flagged and deterministic', async () => {
    const f = makeFixture({ live: false });
    const d = await f.newDraft();
    approve(f, d);
    const r = await publishDraft(f.ctx, d.id, tool);
    expect(r.post.dryRun).toBe(true);
    expect(r.post.url).toContain('example.invalid');
  });
});
