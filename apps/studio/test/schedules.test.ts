/** Scheduled publishing (Req 29.4): only approved drafts, publish when due, cancel on change, retry and lease rules. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
process.env.POLTERGEIST_PG = 'memory';
const { getDb, resetDbForTests } = await import('../src/lib/db/client.ts');
const { user, workspace, scheduledPost } = await import('../src/lib/db/schema.ts');
const { eq } = await import('drizzle-orm');
const s = await import('../src/lib/schedules.ts');

import type { ToolOutcome as Outcome } from '../src/lib/router/normalize.ts';
interface Draft {
  state: string;
  rev: number;
  content_hash: string;
  platform: string;
}
/** A fake social server holding drafts per workspace. */
function fakeSocial() {
  const drafts = new Map<string, Draft>();
  const publishes: string[] = [];
  let publishReply: (() => Outcome) | null = null;
  const callerFor = (wsId: string) => ({
    call: async (_server: string, tool: string, args: Record<string, unknown>): Promise<Outcome> => {
      const key = `${wsId}/${String(args.draft_id)}`;
      const d = drafts.get(key);
      if (!d) return { ok: false, error: { server: 'social', code: 'NOT_FOUND', message: 'No such draft.' } };
      if (tool === 'get_draft') return { ok: true, data: { draft: { ...d } } };
      if (tool === 'publish_draft') {
        publishes.push(key);
        if (publishReply) return publishReply();
        d.state = 'PUBLISHED';
        return { ok: true, data: { type: 'post', url: `https://x.com/p/${String(args.draft_id)}` } };
      }
      return { ok: false, error: { server: 'social', code: 'NOT_FOUND', message: 'No such tool.' } };
    },
  });
  return {
    drafts,
    publishes,
    callerFor,
    set reply(fn: (() => Outcome) | null) {
      publishReply = fn;
    },
  };
}

const NOW = Date.parse('2030-01-01T12:00:00Z');
const at = (ms: number) => new Date(NOW + ms);
const MIN = 60_000;
const WS = 'ws_00000000000000000001';
const OTHER = 'ws_00000000000000000002';
let social: ReturnType<typeof fakeSocial>;
let n = 0;
const draft = (wsId = WS, d: Partial<Draft> = {}) => {
  const id = `drf_${String(++n).padStart(4, '0')}`;
  social.drafts.set(`${wsId}/${id}`, { state: 'APPROVED', rev: 2, content_hash: 'h1', platform: 'x', ...d });
  return id;
};
async function scheduled(id: string, wsId = WS, ms = 10 * MIN) {
  const r = await s.scheduleDraft(social.callerFor(wsId), wsId, 'u1', id, at(ms), NOW);
  if (!r.ok) throw new Error(r.message);
  return r.schedule;
}

beforeAll(async () => {
  const db = await getDb();
  await db.insert(user).values({ id: 'u1', name: 'U', email: 'sched@example.com' });
  await db.insert(workspace).values([
    { id: WS, name: 'A', createdBy: 'u1' },
    { id: OTHER, name: 'B', createdBy: 'u1' },
  ]);
});
beforeEach(async () => {
  social = fakeSocial();
  await (await getDb()).delete(scheduledPost);
});
afterAll(async () => resetDbForTests());

describe('scheduleDraft', () => {
  it('schedules only approved drafts, within a minute to 180 days, once at a time', async () => {
    const call = social.callerFor(WS);
    const pending = draft(WS, { state: 'PENDING_APPROVAL' });
    expect(await s.scheduleDraft(call, WS, 'u1', pending, at(10 * MIN), NOW)).toMatchObject({ ok: false, status: 409, code: 'NOT_APPROVED' });
    expect(await s.scheduleDraft(call, WS, 'u1', 'drf_missing', at(10 * MIN), NOW)).toMatchObject({ ok: false, status: 404 });
    const id = draft();
    expect(await s.scheduleDraft(call, WS, 'u1', id, at(30_000), NOW)).toMatchObject({ ok: false, status: 400 });
    expect(await s.scheduleDraft(call, WS, 'u1', id, at(181 * 24 * 60 * MIN), NOW)).toMatchObject({ ok: false, status: 400 });
    expect(await s.scheduleDraft(call, WS, 'u1', id, new Date('nope'), NOW)).toMatchObject({ ok: false, status: 400 });
    const sch = await scheduled(id);
    expect(sch).toMatchObject({ draftId: id, platform: 'x', state: 'scheduled', attempts: 0 });
    expect(sch.id).toMatch(s.SCHEDULE_ID_RE);
    expect(await s.scheduleDraft(call, WS, 'u1', id, at(20 * MIN), NOW)).toMatchObject({ ok: false, code: 'ALREADY_SCHEDULED' });
    expect((await s.scheduleFor(WS, id))?.id).toBe(sch.id);
    expect(await s.scheduleFor(OTHER, id)).toBeNull();
  });

  it('cancels only an unstarted schedule in the same workspace', async () => {
    const sch = await scheduled(draft());
    expect(await s.cancelSchedule(OTHER, sch.id)).toBe(false);
    expect(await s.cancelSchedule(WS, 'not-an-id')).toBe(false);
    expect(await s.cancelSchedule(WS, sch.id)).toBe(true);
    expect(await s.cancelSchedule(WS, sch.id)).toBe(false);
    expect((await s.scheduleFor(WS, sch.draftId))?.state).toBe('cancelled');
    expect(await s.runDue(social.callerFor, at(60 * MIN))).toMatchObject({ claimed: 0 });
  });
});

describe('runDue', () => {
  it('publishes due posts with the workspace that scheduled them, and leaves later ones', async () => {
    const a = draft();
    const b = draft(OTHER);
    const later = draft();
    await scheduled(a);
    await scheduled(b, OTHER);
    await scheduled(later, WS, 120 * MIN);
    expect(await s.runDue(social.callerFor, at(5 * MIN))).toMatchObject({ claimed: 0 });
    expect(await s.runDue(social.callerFor, at(11 * MIN))).toEqual({ claimed: 2, published: 2, cancelled: 0, retried: 0, failed: 0 });
    expect(social.publishes.sort()).toEqual([`${WS}/${a}`, `${OTHER}/${b}`].sort());
    expect(await s.scheduleFor(WS, a)).toMatchObject({ state: 'published', postUrl: `https://x.com/p/${a}`, attempts: 1 });
    expect((await s.scheduleFor(WS, later))?.state).toBe('scheduled');
    expect(await s.runDue(social.callerFor, at(11 * MIN))).toMatchObject({ claimed: 0 });
  });

  it('cancels instead of publishing when the draft changed, was unapproved or was deleted', async () => {
    const edited = draft();
    const rehashed = draft();
    const unapproved = draft();
    const gone = draft();
    for (const id of [edited, rehashed, unapproved, gone]) await scheduled(id);
    social.drafts.get(`${WS}/${edited}`)!.rev = 3;
    social.drafts.get(`${WS}/${rehashed}`)!.content_hash = 'h2';
    social.drafts.get(`${WS}/${unapproved}`)!.state = 'PENDING_APPROVAL';
    social.drafts.delete(`${WS}/${gone}`);
    expect(await s.runDue(social.callerFor, at(11 * MIN), 10)).toMatchObject({ claimed: 4, cancelled: 4, published: 0 });
    expect(social.publishes).toEqual([]);
    expect((await s.scheduleFor(WS, edited))?.lastError).toMatch(/changed/);
    expect((await s.scheduleFor(WS, gone))?.lastError).toMatch(/no longer exists/);
  });

  it('holds back on RATE_LIMITED, fails on AUTH_REQUIRED, and gives up after three attempts', async () => {
    const limited = draft();
    await scheduled(limited);
    social.reply = () => ({ ok: false, error: { server: 'social', code: 'RATE_LIMITED', message: 'Daily limit.', details: { retry_after_s: 3600 } } });
    expect(await s.runDue(social.callerFor, at(11 * MIN))).toMatchObject({ claimed: 1, retried: 1 });
    expect(await s.scheduleFor(WS, limited)).toMatchObject({ state: 'scheduled', attempts: 0, publishAt: at(71 * MIN).toISOString() });

    const auth = draft();
    await s.cancelSchedule(WS, (await s.scheduleFor(WS, limited))!.id);
    await scheduled(auth);
    social.reply = () => ({ ok: false, error: { server: 'social', code: 'AUTH_REQUIRED', message: 'Token expired.' } });
    expect(await s.runDue(social.callerFor, at(11 * MIN))).toMatchObject({ failed: 1 });
    expect(await s.scheduleFor(WS, auth)).toMatchObject({ state: 'failed', lastError: 'The account needs to be connected again.' });

    const flaky = draft();
    await scheduled(flaky);
    social.reply = () => ({ ok: false, error: { server: 'social', code: 'SERVER_UNAVAILABLE', message: 'Down.' } });
    let t = 11 * MIN;
    for (const expected of [{ retried: 1 }, { retried: 1 }, { failed: 1 }]) {
      expect(await s.runDue(social.callerFor, at(t))).toMatchObject({ claimed: 1, ...expected });
      t += 11 * MIN;
    }
    expect(await s.scheduleFor(WS, flaky)).toMatchObject({ state: 'failed', attempts: 3, lastError: 'Down.' });
  });

  it('reclaims a post whose run died once the lease expires, and not before', async () => {
    const id = draft();
    const sch = await scheduled(id);
    const db = await getDb();
    await db.update(scheduledPost).set({ state: 'running', leaseUntil: at(20 * MIN), attempts: 1 }).where(eq(scheduledPost.id, sch.id));
    expect(await s.runDue(social.callerFor, at(15 * MIN))).toMatchObject({ claimed: 0 });
    expect(await s.runDue(social.callerFor, at(21 * MIN))).toMatchObject({ claimed: 1, published: 1 });
    expect(await s.scheduleFor(WS, id)).toMatchObject({ state: 'published', attempts: 2 });
  });

  it('records an already published draft without publishing it again', async () => {
    const id = draft();
    await scheduled(id);
    social.drafts.get(`${WS}/${id}`)!.state = 'PUBLISHED';
    expect(await s.runDue(social.callerFor, at(11 * MIN))).toMatchObject({ published: 1 });
    expect(social.publishes).toEqual([]);
  });
});
describe('reschedule and the schedule list', () => {
  it('moves a waiting post, keeps the time rules, and refuses one that already ran', async () => {
    const id = draft();
    const sch = await scheduled(id);
    const moved = await s.reschedule(social.callerFor(WS), WS, sch.id, at(60 * MIN), NOW);
    expect(moved).toMatchObject({ ok: true, schedule: { publishAt: at(60 * MIN).toISOString(), state: 'scheduled' } });
    expect(await s.reschedule(social.callerFor(WS), WS, sch.id, at(10), NOW)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    await s.runDue(social.callerFor, at(61 * MIN));
    expect(await s.reschedule(social.callerFor(WS), WS, sch.id, at(120 * MIN), NOW)).toMatchObject({ ok: false, code: 'NOT_CANCELLABLE' });
  });
  it('cancels instead of moving when the draft changed after scheduling', async () => {
    const id = draft();
    const sch = await scheduled(id);
    social.drafts.get(`${WS}/${id}`)!.content_hash = 'edited';
    expect(await s.reschedule(social.callerFor(WS), WS, sch.id, at(30 * MIN), NOW)).toMatchObject({ ok: false, code: 'DRAFT_CHANGED' });
    expect((await s.scheduleFor(WS, id))!.state).toBe('cancelled');
  });
  it('cannot move or see another workspace schedule', async () => {
    const id = draft(OTHER);
    const sch = await scheduled(id, OTHER);
    expect(await s.reschedule(social.callerFor(WS), WS, sch.id, at(30 * MIN), NOW)).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect((await s.plannedPosts(social.callerFor(WS), WS, at(0))).map((p) => p.id)).not.toContain(sch.id);
  });
  it('lists waiting posts in time order with their text, plus recent finished ones', async () => {
    const a = draft(WS, { platform: 'youtube' });
    const b = draft(WS);
    await scheduled(b, WS, 90 * MIN);
    await scheduled(a, WS, 20 * MIN);
    const list = await s.plannedPosts(social.callerFor(WS), WS, at(0));
    expect(list.map((p) => p.draftId)).toEqual([a, b]);
    expect(list[0]).toMatchObject({ state: 'scheduled', platform: 'youtube', caption: '', channels: [] });
  });
});
