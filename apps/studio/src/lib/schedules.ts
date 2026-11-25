/**
 * Scheduled publishing (design 15.4, Req 29.4).
 *
 * - A publisher schedules a draft that is already APPROVED. The schedule records the draft's revision and content hash.
 * - The cron route runs `runDue` every 5 minutes. A due post is published only if the draft is still APPROVED with the
 *   same revision and hash; a draft edited after approval is cancelled, never published.
 * - Rows are claimed with a lease in one statement, so two runs never publish the same post; a run that dies leaves the
 *   lease to expire and the next run picks it up. The social server's own idempotency covers a publish that did finish.
 */
import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from './db/client.ts';
import { scheduledPost, type ScheduleState } from './db/schema.ts';
import type { Caller } from './hosted/mcp.ts';

type Call = Pick<Caller, 'call'>;
export const SCHEDULE_ID_RE = /^sch_[0-9a-f]{16}$/;
const MIN_LEAD_MS = 60_000;
const MAX_LEAD_MS = 180 * 24 * 3600_000;
const LEASE_MS = 10 * 60_000;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 10 * 60_000;

export interface Schedule {
  id: string;
  draftId: string;
  platform: string;
  publishAt: string;
  state: ScheduleState;
  attempts: number;
  lastError: string | null;
  postUrl: string | null;
}
const toSchedule = (r: typeof scheduledPost.$inferSelect): Schedule => ({
  id: r.id,
  draftId: r.draftId,
  platform: r.platform,
  publishAt: r.publishAt.toISOString(),
  state: r.state,
  attempts: r.attempts,
  lastError: r.lastError,
  postUrl: r.postUrl,
});
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const draftOf = (data: unknown): Record<string, unknown> | null => (isObj(data) && isObj(data.draft) ? data.draft : null);

export type ScheduleResult = { ok: true; schedule: Schedule } | { ok: false; status: number; code: string; message: string };

export async function scheduleDraft(call: Call, workspaceId: string, userId: string, draftId: string, publishAt: Date, now = Date.now()): Promise<ScheduleResult> {
  const t = publishAt.getTime();
  if (!Number.isFinite(t) || t < now + MIN_LEAD_MS) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Pick a time at least a minute from now, or publish now instead.' };
  if (t > now + MAX_LEAD_MS) return { ok: false, status: 400, code: 'INVALID_INPUT', message: 'Pick a time within the next 180 days.' };
  const r = await call.call('social', 'get_draft', { draft_id: draftId });
  if (!r.ok) return { ok: false, status: r.error.code === 'NOT_FOUND' ? 404 : 502, code: r.error.code, message: r.error.message };
  const d = draftOf(r.data);
  if (!d || d.state !== 'APPROVED') return { ok: false, status: 409, code: 'NOT_APPROVED', message: 'Approve the draft first; only approved text can be scheduled.' };
  const db = await getDb();
  const active = await db
    .select({ id: scheduledPost.id })
    .from(scheduledPost)
    .where(and(eq(scheduledPost.workspaceId, workspaceId), eq(scheduledPost.draftId, draftId), inArray(scheduledPost.state, ['scheduled', 'running'])))
    .limit(1);
  if (active.length) return { ok: false, status: 409, code: 'ALREADY_SCHEDULED', message: 'This draft is already scheduled. Cancel that first to pick another time.' };
  const id = `sch_${randomBytes(8).toString('hex')}`;
  await db.insert(scheduledPost).values({ id, workspaceId, draftId, platform: String(d.platform), rev: Number(d.rev), contentHash: String(d.content_hash), publishAt, createdBy: userId });
  const [row] = await db.select().from(scheduledPost).where(eq(scheduledPost.id, id));
  return { ok: true, schedule: toSchedule(row!) };
}

/** The draft's current or most recent schedule, if any. */
export async function scheduleFor(workspaceId: string, draftId: string): Promise<Schedule | null> {
  const db = await getDb();
  const [row] = await db
    .select()
    .from(scheduledPost)
    .where(and(eq(scheduledPost.workspaceId, workspaceId), eq(scheduledPost.draftId, draftId)))
    .orderBy(desc(scheduledPost.createdAt))
    .limit(1);
  return row ? toSchedule(row) : null;
}

/** Only a schedule that has not started can be cancelled. */
export async function cancelSchedule(workspaceId: string, id: string): Promise<boolean> {
  if (!SCHEDULE_ID_RE.test(id)) return false;
  const db = await getDb();
  const r = await db
    .update(scheduledPost)
    .set({ state: 'cancelled', lastError: 'Cancelled.', updatedAt: new Date() })
    .where(and(eq(scheduledPost.id, id), eq(scheduledPost.workspaceId, workspaceId), eq(scheduledPost.state, 'scheduled')))
    .returning({ id: scheduledPost.id });
  return r.length > 0;
}

export interface RunSummary {
  claimed: number;
  published: number;
  cancelled: number;
  retried: number;
  failed: number;
}

async function settle(id: string, set: Partial<typeof scheduledPost.$inferInsert>): Promise<void> {
  const db = await getDb();
  await db.update(scheduledPost).set({ ...set, leaseUntil: null, updatedAt: new Date() }).where(eq(scheduledPost.id, id));
}

/** Publishes due posts. `callerFor` gives a caller bound to one workspace. */
export async function runDue(callerFor: (workspaceId: string) => Call, now = new Date(), limit = 5): Promise<RunSummary> {
  const db = await getDb();
  const lease = new Date(now.getTime() + LEASE_MS);
  const claimed = await db.execute(sql`
    UPDATE scheduled_post SET state = 'running', lease_until = ${lease}, attempts = attempts + 1, updated_at = ${now}
    WHERE id IN (
      SELECT id FROM scheduled_post
      WHERE (state = 'scheduled' AND publish_at <= ${now}) OR (state = 'running' AND lease_until < ${now})
      ORDER BY publish_at LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    RETURNING id, workspace_id, draft_id, rev, content_hash, attempts`);
  const rows = claimed.rows as { id: string; workspace_id: string; draft_id: string; rev: number; content_hash: string; attempts: number }[];
  const sum: RunSummary = { claimed: rows.length, published: 0, cancelled: 0, retried: 0, failed: 0 };
  for (const row of rows) {
    const call = callerFor(row.workspace_id);
    const got = await call.call('social', 'get_draft', { draft_id: row.draft_id });
    const d = got.ok ? draftOf(got.data) : null;
    if (!got.ok && got.error.code === 'NOT_FOUND') {
      await settle(row.id, { state: 'cancelled', lastError: 'The draft no longer exists.' });
      sum.cancelled++;
      continue;
    }
    if (d && d.state === 'PUBLISHED') {
      await settle(row.id, { state: 'published', lastError: null });
      sum.published++;
      continue;
    }
    if (d && (d.state !== 'APPROVED' || Number(d.rev) !== Number(row.rev) || d.content_hash !== row.content_hash)) {
      await settle(row.id, { state: 'cancelled', lastError: 'The draft changed after it was scheduled. Approve it again and schedule it again.' });
      sum.cancelled++;
      continue;
    }
    const r = d ? await call.call('social', 'publish_draft', { draft_id: row.draft_id }) : got;
    if (r.ok && isObj(r.data) && r.data.type === 'post') {
      await settle(row.id, { state: 'published', postUrl: typeof r.data.url === 'string' ? r.data.url : null, lastError: null });
      sum.published++;
      continue;
    }
    const err = r.ok ? { code: 'BAD_RESPONSE', message: 'The social server returned something unexpected.', details: undefined } : r.error;
    if (err.code === 'NOT_APPROVED') {
      await settle(row.id, { state: 'cancelled', lastError: 'The draft is no longer approved.' });
      sum.cancelled++;
    } else if (err.code === 'RATE_LIMITED') {
      const after = isObj(err.details) && typeof err.details.retry_after_s === 'number' ? err.details.retry_after_s * 1000 : RETRY_MS;
      await settle(row.id, { state: 'scheduled', publishAt: new Date(now.getTime() + Math.max(5 * 60_000, after)), attempts: 0, lastError: `Held back: ${err.message}` });
      sum.retried++;
    } else if (err.code === 'AUTH_REQUIRED' || row.attempts >= MAX_ATTEMPTS) {
      await settle(row.id, { state: 'failed', lastError: err.code === 'AUTH_REQUIRED' ? 'The account needs to be connected again.' : err.message });
      sum.failed++;
    } else {
      await settle(row.id, { state: 'scheduled', publishAt: new Date(now.getTime() + RETRY_MS), lastError: err.message });
      sum.retried++;
    }
  }
  return sum;
}
