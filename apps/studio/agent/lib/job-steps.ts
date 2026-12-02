/**
 * Workflow steps for media jobs (design 14.6). Steps hold the side effects, so the workflow body stays deterministic on
 * replay. Each step talks to the media server as the turn's user, and records the job with the Studio for its cards.
 */
import { renderWorkerEnabled, studioUrl } from '../../src/lib/server-endpoints.ts';
import { callTool, type CallResult } from './mcp.ts';
import { fastArgs, hyperframesArgs } from './spec-render.ts';
import { specCall } from './clip-spec.ts';
import { clipSpecSchema } from '@poltergeist/clip-spec';
import { explainerSchema, luminance, type ExplainerSpec } from '@poltergeist/clip-spec/explainer';
import { alignExplainer, type NarrationWord } from '@poltergeist/clip-spec/narration';
import { alignStory } from '@poltergeist/clip-spec/story';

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

async function recordWithStudio(scope: JobScope, job: JobState, server: JobServerId): Promise<void> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  // Best effort: the card falls back to the tool's own progress if the Studio cannot record the job.
  await fetch(`${studioUrl()}/api/internal/jobs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ id: job.job_id, server, kind: job.kind, state: job.state }),
    redirect: 'error',
  }).catch(() => undefined);
}

export type JobServerId = 'media' | 'render';
export async function startJobStep(scope: JobScope, tool: string, args: Record<string, unknown>, signal?: AbortSignal, server: JobServerId = 'media'): Promise<StepResult> {
  'use step';
  if (signal?.aborted) return { ok: false, error: { code: 'CANCELLED', message: 'The call was cancelled.' } };
  const callbacks = (process.env.POLTERGEIST_CALLBACK_KEY?.length ?? 0) >= 32;
  let r = await callTool(server, scope.workspace, tool, callbacks ? { ...args, callback_url: `${studioUrl()}/api/jobs/callback` } : args);
  // A host that does not allow this Studio as a callback target still runs the job; the agent polls either way.
  if (!r.ok && callbacks && r.error.code !== 'RATE_LIMITED' && /callback_url|no_callback_key/.test(JSON.stringify(r.error.details ?? ''))) {
    r = await callTool(server, scope.workspace, tool, args);
  }
  const started = asJob(r);
  if (started.ok) await recordWithStudio(scope, started.job, server);
  return started;
}

/** Reads the job, or cancels it when the call was cancelled (a body paused in sleep does not see the signal; a step does). */
export async function pollJobStep(scope: JobScope, jobId: string, signal: AbortSignal, server: JobServerId = 'media'): Promise<StepResult> {
  'use step';
  if (signal.aborted) return asJob(await callTool(server, scope.workspace, 'cancel_job', { job_id: jobId }));
  return asJob(await callTool(server, scope.workspace, 'get_job', { job_id: jobId }));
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

export type Prepared = { ok: true; server: JobServerId; args: Record<string, unknown>; notes: string[] } | { ok: false; error: { code: string; message: string; details?: unknown } };
/**
 * Reads the spec's current revision and turns it into a render job: `fast` for the media server's ffmpeg path, `hyperframes` for the
 * render worker (after making the proxy footage). In a channel with a brand kit the fast render gets the kit's logo, intro, outro and font.
 */
export async function prepareSpecRenderStep(scope: JobScope, input: { clip_id: string; quality: 'fast' | 'draft' | 'standard'; brand: 'channel' | 'none' }, channelId: string | null): Promise<Prepared> {
  'use step';
  const got = await specCall({ ...scope, channel: channelId }, input.quality === 'fast' ? { action: 'get', clip_id: input.clip_id } : { action: 'proxy', clip_id: input.clip_id });
  if (got.type === 'error') return { ok: false, error: (got as { error: { code: string; message: string } }).error };
  const parsed = clipSpecSchema.safeParse(got.spec);
  if (!parsed.success) return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The clip spec could not be read.' } };
  const spec = parsed.data;
  const notes: string[] = [`Rendering revision ${spec.rev} of the clip.`];
  let brand: Record<string, unknown> | null = null;
  if (input.brand === 'channel' && channelId) {
    const kit = await brandStep(scope, channelId);
    if (kit.ok) brand = kit.brand;
    else notes.push('The channel brand kit could not be read, so this render has no brand kit.');
  }
  if (input.quality === 'fast') {
    const f = fastArgs(spec);
    return { ok: true, server: 'media', args: { ...f.args, ...(brand ? { brand } : {}) }, notes: [...notes, ...f.notes] };
  }
  if (!renderWorkerEnabled()) return { ok: false, error: { code: 'DEPENDENCY_MISSING', message: 'HyperFrames rendering is not switched on for this Studio yet. Render with quality "fast" instead.' } };
  const proxy = (got.proxy ?? null) as { proxyId?: string } | null;
  if (!proxy?.proxyId) return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The proxy footage was not made.' } };
  const family = (brand?.caption as { font?: string } | undefined)?.font;
  if (brand) notes.push('The HyperFrames render uses the kit\'s caption font when it is a built-in one. The logo, an uploaded font and the intro and outro are added by the fast render only.');
  return { ok: true, server: 'render', args: hyperframesArgs(spec, proxy.proxyId, input.quality, family), notes };
}

/** The channel's colours and font for an explainer, from the Studio. Null when the channel has no brand kit or it cannot be read. */
async function lookFor(scope: JobScope, channelId: string): Promise<{ palette: { fields: string[]; accent: string }; font?: string } | null> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const res = await fetch(`${studioUrl()}/api/internal/brand?channel=${encodeURIComponent(channelId)}`, {
    headers: { 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    cache: 'no-store',
    redirect: 'error',
  }).catch(() => null);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { look?: { palette: { fields: string[]; accent: string }; font?: string } | null } | null;
  return body?.look ?? null;
}
/** A near-black field is the look this renderer exists to avoid. */
const NEAR_BLACK = 0.04;
export interface ExplainerInput {
  video_id: string;
  transcript_id: string;
  spec: unknown;
  quality: 'draft' | 'standard';
  brand: 'channel' | 'none';
}
/**
 * Everything the render needs, made from the model's scenes: the narration's word timings (from the transcript, never from the
 * model) set each scene's start and its words' reveal times; the narration becomes AAC; the channel's brand kit sets the colours and font.
 */
export async function prepareExplainerStep(scope: JobScope, input: ExplainerInput, channelId: string | null): Promise<Prepared> {
  'use step';
  if (!renderWorkerEnabled()) return { ok: false, error: { code: 'DEPENDENCY_MISSING', message: 'HyperFrames rendering is not switched on for this Studio yet.' } };
  const parsed = explainerSchema.safeParse(input.spec);
  if (!parsed.success) return { ok: false, error: { code: 'INVALID_INPUT', message: 'The explainer scenes are not valid.', details: { fields: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'spec', reason: i.message })) } } };
  let spec: ExplainerSpec = parsed.data;
  const notes: string[] = [];
  const look = input.brand === 'channel' && channelId ? await lookFor(scope, channelId) : null;
  if (look) {
    spec = { ...spec, palette: look.palette as ExplainerSpec['palette'], ...(look.font ? { font: look.font as ExplainerSpec['font'] } : {}) };
    notes.push("The channel's brand kit sets the colours" + (look.font ? ' and the font.' : '.'));
    if (look.font === 'Impact') notes.push('Impact cannot be loaded by the renderer, so the bundled display font is used.');
  } else if (spec.palette.fields.some((f) => luminance(f) < NEAR_BLACK)) {
    return { ok: false, error: { code: 'INVALID_INPUT', message: 'A near-black field is not allowed. Leave out palette to use the default flat colours.', details: { fields: [{ field: 'palette.fields', reason: 'near-black' }] } } };
  }
  const seg = await callTool('media', scope.workspace, 'get_transcript_segment', { transcript_id: input.transcript_id, start_s: 0, end_s: 3600 });
  if (!seg.ok) return { ok: false, error: seg.error };
  const t = seg.data as { video_id?: string; duration_s?: number; words?: NarrationWord[]; truncated?: boolean };
  if (t.video_id !== input.video_id) return { ok: false, error: { code: 'INVALID_INPUT', message: 'That transcript belongs to a different file.', details: { fields: [{ field: 'transcript_id', reason: 'different video' }] } } };
  if (t.truncated || !Array.isArray(t.words)) return { ok: false, error: { code: 'LIMIT_EXCEEDED', message: 'The narration is too long for an explainer (up to 5 minutes).' } };
  const aligned = alignExplainer(spec, t.words, Number(t.duration_s) || 0);
  if (!aligned.ok) return { ok: false, error: { code: 'INVALID_INPUT', message: 'The scenes do not fit the narration. Fix these and call again.', details: { fields: aligned.problems } } };
  const audio = await callTool('media', scope.workspace, 'prepare_audio', { video_id: input.video_id });
  if (!audio.ok) return { ok: false, error: audio.error };
  const audioId = (audio.data as { audio_id?: string }).audio_id;
  if (!audioId) return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The narration audio was not prepared.' } };
  notes.push(`${aligned.spec.scenes.length} scenes, each starting on the word that introduces it.`);
  return { ok: true, server: 'render', args: { spec: aligned.spec, audio_id: audioId, quality: input.quality }, notes };
}
export interface StoryJobInput {
  video_id: string;
  transcript_id: string;
  story: unknown;
  pack: 'flat-vector' | 'ink-cel';
}
/**
 * Everything a story render needs: the narration's word timings (from the transcript, never from the model) set each shot's
 * start, its caption words and their reveal times; the narration becomes AAC. The render job (`start_story`) runs on the media server.
 */
export async function prepareStoryStep(scope: JobScope, input: StoryJobInput): Promise<Prepared> {
  'use step';
  const seg = await callTool('media', scope.workspace, 'get_transcript_segment', { transcript_id: input.transcript_id, start_s: 0, end_s: 3600 });
  if (!seg.ok) return { ok: false, error: seg.error };
  const t = seg.data as { video_id?: string; duration_s?: number; words?: NarrationWord[]; truncated?: boolean };
  if (t.video_id !== input.video_id) return { ok: false, error: { code: 'INVALID_INPUT', message: 'That transcript belongs to a different file.', details: { fields: [{ field: 'transcript_id', reason: 'different video' }] } } };
  if (t.truncated || !Array.isArray(t.words)) return { ok: false, error: { code: 'LIMIT_EXCEEDED', message: 'The narration is too long for a story video (up to 5 minutes).' } };
  const aligned = alignStory(input.story, t.words, Number(t.duration_s) || 0);
  if (!aligned.ok) return { ok: false, error: { code: 'INVALID_INPUT', message: 'The shots do not fit the narration. Fix these and call again.', details: { fields: aligned.problems } } };
  const audio = await callTool('media', scope.workspace, 'prepare_audio', { video_id: input.video_id });
  if (!audio.ok) return { ok: false, error: audio.error };
  const audioId = (audio.data as { audio_id?: string }).audio_id;
  if (!audioId) return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The narration audio was not prepared.' } };
  return { ok: true, server: 'media', args: { story: aligned.story, pack: input.pack, audio_id: audioId }, notes: [`${aligned.story.shots.length} shots, each starting on the word that introduces it.`] };
}
/** Makes the finished explainer a source (video_id) in the media server, so it can be transcribed and cut like an upload. */
export async function adoptExplainerStep(scope: JobScope, explainerId: string, title: string | null): Promise<{ ok: true; video: Record<string, unknown> } | { ok: false; error: { code: string; message: string; details?: unknown } }> {
  'use step';
  const r = await callTool('media', scope.workspace, 'adopt_render', { explainer_id: explainerId, ...(title ? { title } : {}) });
  return r.ok ? { ok: true, video: r.data as Record<string, unknown> } : { ok: false, error: r.error };
}
