/**
 * The shared body of the long media tools (transcribe_video, analyze_signals, render_clip). Each is an eve task: the model
 * gets a receipt at once, and the result arrives in a later message (design 14.6, Req 26).
 *
 * The body starts the job, then polls it with eve's durable `sleep`, which holds no compute while waiting. Polling every
 * 3 s for the first minute, then every 10 s, keeps progress live and stays inside eve's 30 s cancel window, so a cancelled
 * task reaches `pollJobStep` in time to cancel the job on the server.
 */
import { sleep } from 'eve/workflow';
import { pollJobStep, startJobStep, type JobState } from './job-steps.ts';
import { currentUser } from './user.ts';

const START_TOOL: Record<string, string> = {
  transcribe_video: 'start_transcription',
  analyze_signals: 'start_signal_analysis',
  render_clip: 'start_render',
};

/** Consecutive failed reads before giving up on a job the server no longer answers for. */
const MAX_READ_FAILURES = 30;

function progress(job: JobState) {
  return { job_id: job.job_id, state: job.state, pct: job.pct, stage: job.stage };
}

interface MediaJobContext {
  toolName: string;
  abortSignal: AbortSignal;
  session: { auth: { current?: { principalId?: string; principalType?: string } | null } };
}

export async function* runMediaJob(input: Record<string, unknown>, ctx: MediaJobContext) {
  'use workflow';
  const userId = currentUser(ctx);
  const tool = START_TOOL[ctx.toolName];
  if (!tool) return { type: 'error', error: { code: 'INTERNAL_ERROR', message: `No job for ${ctx.toolName}.` } };

  const started = await startJobStep(userId, tool, input);
  if (!started.ok) return { type: 'error', error: started.error };
  let job = started.job;
  yield progress(job);

  let polls = 0;
  let failures = 0;
  while (job.state === 'queued' || job.state === 'running') {
    await sleep(polls < 20 ? 3_000 : 10_000);
    polls++;
    const next = await pollJobStep(userId, job.job_id, ctx.abortSignal);
    if (!next.ok) {
      if (++failures >= MAX_READ_FAILURES) return { type: 'error', job_id: job.job_id, error: next.error };
      continue;
    }
    failures = 0;
    job = next.job;
    yield progress(job);
  }

  if (job.state === 'done' && job.result) return job.result;
  if (job.state === 'cancelled') return { type: 'cancelled', job_id: job.job_id };
  return { type: 'error', job_id: job.job_id, error: job.error ?? { code: 'JOB_FAILED', message: 'The job failed.' } };
}
