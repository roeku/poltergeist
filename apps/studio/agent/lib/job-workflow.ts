/**
 * The shared body of the long media tools (transcribe_video, analyze_signals, render_clip). Each is an eve task: the model
 * gets a receipt at once, and the result arrives in a later message (design 14.6, Req 26).
 *
 * The body starts the job, then polls it with eve's durable `sleep`, which holds no compute while waiting. Polling every
 * 3 s for the first minute, then every 10 s, keeps progress live and stays inside eve's 30 s cancel window, so a cancelled
 * task reaches `pollJobStep` in time to cancel the job on the server.
 */
import { sleep } from 'eve/workflow';
import { adoptExplainerStep, brandStep, pollJobStep, prepareExplainerStep, prepareSpecRenderStep, prepareStoryStep, startJobStep, type ExplainerInput, type StoryJobInput, type JobServerId, type JobState } from './job-steps.ts';
import { currentChannel, currentUser, currentWorkspace } from './user.ts';

const START_TOOL: Record<string, string> = {
  transcribe_video: 'start_transcription',
  analyze_signals: 'start_signal_analysis',
  render_clip: 'start_render',
  find_highlights: 'start_highlights',
  render_lofi: 'start_lofi',
};

/** Consecutive failed reads before giving up on a job the server no longer answers for. */
const MAX_READ_FAILURES = 30;
/** Start attempts while the user's queue on the media server is full (RATE_LIMITED), about 20 minutes at 30 s. */
const MAX_START_ATTEMPTS = 40;

function progress(job: JobState) {
  return { job_id: job.job_id, state: job.state, pct: job.pct, stage: job.stage };
}

function retryAfterMs(details: unknown): number {
  const s = typeof details === 'object' && details !== null ? (details as { retry_after_s?: unknown }).retry_after_s : undefined;
  return Math.min(60, Math.max(5, typeof s === 'number' && Number.isFinite(s) ? s : 30)) * 1000;
}
interface MediaJobContext {
  toolName: string;
  abortSignal: AbortSignal;
  session: { auth: { current?: { principalId?: string; principalType?: string; attributes?: Record<string, unknown> } | null; initiator?: { principalId?: string; principalType?: string; attributes?: Record<string, unknown> } | null } };
}

export async function* runMediaJob(input: Record<string, unknown>, ctx: MediaJobContext) {
  'use workflow';
  const scope = { workspace: currentWorkspace(ctx), user: currentUser(ctx) };
  let tool = START_TOOL[ctx.toolName];
  let server: JobServerId = 'media';
  if (!tool && ctx.toolName !== 'render_clip_spec' && ctx.toolName !== 'render_explainer' && ctx.toolName !== 'create_story_scene') return { type: 'error', error: { code: 'INTERNAL_ERROR', message: `No job for ${ctx.toolName}.` } };

  let args = input;
  let brandNote: string | null = null;
  let prepNotes: string[] = [];
  let explainerTitle: string | null = null;
  if (ctx.toolName === 'render_clip_spec') {
    const prepared = await prepareSpecRenderStep(scope, input as { clip_id: string; quality: 'fast' | 'draft' | 'standard'; brand: 'channel' | 'none' }, currentChannel(ctx));
    if (!prepared.ok) return { type: 'error', error: prepared.error };
    server = prepared.server;
    tool = 'start_render';
    args = prepared.args;
    prepNotes = prepared.notes;
    brandNote = prepared.notes.find((n) => n.includes('brand kit could not')) ?? null;
  }
  if (ctx.toolName === 'render_explainer') {
    yield { job_id: null, state: 'queued', pct: 0, stage: "Timing the scenes to the narration" };
    const prepared = await prepareExplainerStep(scope, input as unknown as ExplainerInput, currentChannel(ctx));
    if (!prepared.ok) return { type: 'error', error: prepared.error };
    server = prepared.server;
    tool = 'start_explainer';
    args = prepared.args;
    prepNotes = prepared.notes;
    explainerTitle = (prepared.args.spec as { title?: string }).title ?? null;
  }
  if (ctx.toolName === 'create_story_scene') {
    yield { job_id: null, state: 'queued', pct: 0, stage: 'Timing the shots to the narration' };
    const prepared = await prepareStoryStep(scope, input as unknown as StoryJobInput);
    if (!prepared.ok) return { type: 'error', error: prepared.error };
    server = prepared.server;
    tool = 'start_story';
    args = prepared.args;
    prepNotes = prepared.notes;
  }
  if (ctx.toolName === 'render_clip' || ctx.toolName === 'render_lofi') {
    // `brand` in the model's input is only a choice ('channel' or 'none'); the kit itself always comes from the Studio.
    const { brand: choice, ...rest } = input as { brand?: unknown } & Record<string, unknown>;
    args = rest;
    const channelId = currentChannel(ctx);
    if (choice !== 'none' && channelId) {
      const kit = await brandStep(scope, channelId);
      if (kit.ok && kit.brand) args = { ...rest, brand: kit.brand };
      else if (!kit.ok) brandNote = 'The channel brand kit could not be read, so this render has no brand kit.';
    }
  }
  let started = await startJobStep(scope, tool!, args, ctx.abortSignal, server);
  // A full queue frees up as earlier jobs finish: wait and try again instead of failing.
  for (let attempt = 1; !started.ok && started.error.code === 'RATE_LIMITED' && attempt < MAX_START_ATTEMPTS; attempt++) {
    yield { job_id: null, state: 'queued', pct: 0, stage: 'Waiting for room in the queue' };
    await sleep(retryAfterMs(started.error.details));
    started = await startJobStep(scope, tool!, args, ctx.abortSignal, server);
  }
  if (!started.ok) return started.error.code === 'CANCELLED' ? { type: 'cancelled' } : { type: 'error', error: started.error };
  let job = started.job;
  yield { ...progress(job), ...(brandNote ? { stage: brandNote } : {}) };

  let polls = 0;
  let failures = 0;
  while (job.state === 'queued' || job.state === 'running') {
    await sleep(polls < 20 ? 3_000 : 10_000);
    polls++;
    const next = await pollJobStep(scope, job.job_id, ctx.abortSignal, server);
    if (!next.ok) {
      if (++failures >= MAX_READ_FAILURES) return { type: 'error', job_id: job.job_id, error: next.error };
      continue;
    }
    failures = 0;
    job = next.job;
    yield progress(job);
  }

  // What was rendered (the revision) and what this quality leaves out go on the clip's notes, so the card says them.
  if (job.state === 'done' && job.result && ctx.toolName === 'render_explainer') {
    const made = job.result as { explainer_id?: string };
    const adopted = made.explainer_id ? await adoptExplainerStep(scope, made.explainer_id, explainerTitle) : null;
    if (!adopted?.ok) return { type: 'error', job_id: job.job_id, error: adopted?.error ?? { code: 'INTERNAL_ERROR', message: 'The video was rendered but could not be added to the library.' } };
    // The finished video is a normal source now: `video_id` works with transcribe_video, find_highlights and render_clip.
    return { ...job.result, type: 'explainer', video_id: adopted.video.video_id, notes: [...prepNotes, ...(Array.isArray(job.result.notes) ? (job.result.notes as unknown[]) : [])] };
  }
  if (job.state === 'done' && job.result) return prepNotes.length ? { ...job.result, notes: [...prepNotes, ...(Array.isArray(job.result.notes) ? (job.result.notes as unknown[]) : [])] } : job.result;
  if (job.state === 'cancelled') return { type: 'cancelled', job_id: job.job_id };
  return { type: 'error', job_id: job.job_id, error: job.error ?? { code: 'JOB_FAILED', message: 'The job failed.' } };
}
