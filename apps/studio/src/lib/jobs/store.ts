/**
 * The Studio's copy of each job's state (design 14.6), so cards show progress after a reload (Req 26.2).
 * The agent records a job when it starts one; signed callbacks from the server host keep it current.
 */
import { and, eq, lt } from 'drizzle-orm';
import * as z from 'zod/v4';
import { getDb } from '../db/client.ts';
import { jobs, type JobRow } from '../db/schema.ts';
import { ensureLocalUser } from '../workspaces.ts';
import { JOB_ID_RE } from './sign.ts';

export const JOB_STATES = ['queued', 'running', 'done', 'failed', 'cancelled'] as const;

export const recordInput = z.object({
  id: z.string().regex(JOB_ID_RE),
  server: z.enum(['media', 'render']),
  kind: z.string().min(1).max(40),
  state: z.enum(JOB_STATES).default('queued'),
  chatId: z.string().max(100).optional(),
});

export const callbackBody = z.object({
  type: z.literal('job'),
  job_id: z.string().regex(JOB_ID_RE),
  event: z.enum(['running', 'progress', 'done', 'failed', 'cancelled']),
  state: z.enum(JOB_STATES),
  pct: z.number().min(0).max(1),
  stage: z.string().max(200).nullable(),
  result: z.record(z.string(), z.unknown()).nullable(),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }).nullable(),
  seq: z.number().int().min(1),
});

/** Records a job the agent started, in a workspace, for the user who started it (the workspace's own id for a personal workspace). */
export async function recordJob(workspaceId: string, input: z.infer<typeof recordInput>, userId = workspaceId): Promise<void> {
  const db = await getDb();
  await ensureLocalUser(userId);
  await db
    .insert(jobs)
    .values({ id: input.id, userId, workspaceId, server: input.server, kind: input.kind, state: input.state, chatId: null })
    .onConflictDoNothing();
}

/** Applies one signed callback. Older or repeated deliveries (lower seq) are ignored. Returns false for an unknown job. */
export async function applyCallback(body: z.infer<typeof callbackBody>): Promise<boolean> {
  const db = await getDb();
  const updated = await db
    .update(jobs)
    .set({ state: body.state, pct: body.pct, stage: body.stage, result: body.result, error: body.error, lastSeq: body.seq, updatedAt: new Date() })
    .where(and(eq(jobs.id, body.job_id), lt(jobs.lastSeq, body.seq)))
    .returning({ id: jobs.id });
  if (updated.length) return true;
  const exists = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, body.job_id)).limit(1);
  return exists.length > 0;
}

export async function jobForWorkspace(workspaceId: string, id: string): Promise<JobRow | null> {
  if (!JOB_ID_RE.test(id)) return null;
  const db = await getDb();
  const rows = await db.select().from(jobs).where(and(eq(jobs.id, id), eq(jobs.workspaceId, workspaceId))).limit(1);
  return rows[0] ?? null;
}

export function publicJob(row: JobRow) {
  return { id: row.id, kind: row.kind, state: row.state, pct: row.pct, stage: row.stage, result: row.result, error: row.error, updatedAt: row.updatedAt };
}
