/**
 * Workflow steps for media jobs (design 14.6). Steps hold the side effects, so the workflow body stays deterministic on
 * replay. Each step talks to the media server as the turn's user, and records the job with the Studio for its cards.
 */
import { studioUrl } from '../../src/lib/server-endpoints.ts';
import { callTool, type CallResult } from './mcp.ts';

export interface JobState {
  job_id: string;
  kind: string;
  state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  pct: number;
  stage: string | null;
  result: Record<string, unknown> | null;
  error: { code: string; message: string; details?: unknown } | null;
}

/** Whose job it is: the workspace's folder on the media host, and the user who started it. Plain data, for workflow steps. */
export interface JobScope {
  workspace: string;
  user: string;
}
export type StepResult = { ok: true; job: JobState } | { ok: false; error: { code: string; message: string; details?: unknown } };

function asJob(r: CallResult): StepResult {
  return r.ok ? { ok: true, job: r.data as unknown as JobState } : { ok: false, error: r.error };
}

async function recordWithStudio(scope: JobScope, job: JobState): Promise<void> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  // Best effort: the card falls back to the tool's own progress if the Studio cannot record the job.
  await fetch(`${studioUrl()}/api/internal/jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ id: job.job_id, server: 'media', kind: job.kind, state: job.state }),
    redirect: 'error',
  }).catch(() => undefined);
}

export async function startJobStep(scope: JobScope, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<StepResult> {
  'use step';
  if (signal?.aborted) return { ok: false, error: { code: 'CANCELLED', message: 'The call was cancelled.' } };
  const callbacks = (process.env.POLTERGEIST_CALLBACK_KEY?.length ?? 0) >= 32;
  let r = await callTool('media', scope.workspace, tool, callbacks ? { ...args, callback_url: `${studioUrl()}/api/jobs/callback` } : args);
  // A host that does not allow this Studio as a callback target still runs the job; the agent polls either way.
  if (!r.ok && callbacks && r.error.code !== 'RATE_LIMITED' && JSON.stringify(r.error.details ?? '').includes('callback_url')) {
    r = await callTool('media', scope.workspace, tool, args);
  }
  const started = asJob(r);
  if (started.ok) await recordWithStudio(scope, started.job);
  return started;
}

/** Reads the job, or cancels it when the call was cancelled (a body paused in sleep does not see the signal; a step does). */
export async function pollJobStep(scope: JobScope, jobId: string, signal: AbortSignal): Promise<StepResult> {
  'use step';
  if (signal.aborted) return asJob(await callTool('media', scope.workspace, 'cancel_job', { job_id: jobId }));
  return asJob(await callTool('media', scope.workspace, 'get_job', { job_id: jobId }));
}

/**
 * The channel's brand kit as the media server takes it (file references included), read from the Studio for this turn's
 * channel. The channel id comes from the turn's auth. A failure means "no kit": the render goes ahead without it and says so.
 */
export async function brandStep(scope: JobScope, channelId: string): Promise<{ ok: true; brand: Record<string, unknown> | null } | { ok: false }> {
  'use step';
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const res = await fetch(`${studioUrl()}/api/internal/brand?channel=${encodeURIComponent(channelId)}`, {
    headers: { 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    cache: 'no-store',
    redirect: 'error',
  }).catch(() => null);
  if (!res?.ok) return { ok: false };
  const body = (await res.json().catch(() => null)) as { brand?: Record<string, unknown> | null } | null;
  return { ok: true, brand: body?.brand ?? null };
}
