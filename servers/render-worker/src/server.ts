import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { SAFE_FONTS } from '@poltergeist/clip-spec/brand';
import { defineTool } from '@poltergeist/shared';
import { JOB_ID_RE, type JobManager } from './jobs.ts';
import { AUDIO_ID_RE, defaultConfig, renderExplainer, renderSpec, renderStoryScene, validateExplainer, validateRender, validateStoryScene, PROXY_ID_RE, type RenderConfig } from './render.ts';
import { join } from 'node:path';
export interface WorkerContext {
  /** The workspace this request is for. From the service headers in HTTP mode, `local` over stdio. */
  scope: string;
  /** Workspace data folder (`<base>/workspaces/<scope>`). */
  dataDir: string;
  jobs: JobManager;
  env: NodeJS.ProcessEnv;
  /** Tests replace this to point at a fake HyperFrames. */
  config?: (clipsDir: string, workDir: string) => RenderConfig;
}
const callbackUrl = z.string().max(2048).optional();
const job = z.object({ type: z.literal('job') }).passthrough();
export function createRenderServer(ctx: WorkerContext): McpServer {
  const server = new McpServer({ name: 'render-worker', version: '0.1.0' });
  // Like the media server: the output-folder override applies to the single local user only, never to a hosted workspace.
  const clipsDir = ctx.scope === 'local' && ctx.env.POLTERGEIST_OUTPUT_DIR ? ctx.env.POLTERGEIST_OUTPUT_DIR : join(ctx.dataDir, 'clips');
  const folder = join(ctx.dataDir, 'render-jobs');
  const workDir = join(ctx.dataDir, 'render-work');
  defineTool(
    server,
    'start_render',
    {
      description:
        'Render a Clip_Spec with HyperFrames as a background job. Returns a job id at once; poll get_job or wait for the callback. proxy_id comes from the media server\'s make_proxy for the same range. quality draft is quick, standard is the finished look. The caption .srt is written next to the clip.',
      input: z
        .object({
          spec: z.record(z.string(), z.unknown()),
          proxy_id: z.string().regex(PROXY_ID_RE),
          quality: z.enum(['draft', 'standard']).default('standard'),
          /** A built-in family from the brand kit. Uploaded fonts and logos are not used by this renderer yet. */
          caption_font: z.enum(SAFE_FONTS).optional(),
          callback_url: callbackUrl,
        })
        .strict(),
      output: job,
    },
    async (a) => {
      const cfg = (ctx.config ?? ((c, w) => defaultConfig(ctx.env, c, w)))(clipsDir, workDir);
      validateRender(clipsDir, a.spec, a.proxy_id); // bad input is refused now, not inside the job
      const started = ctx.jobs.start({
        scope: ctx.scope,
        folder,
        kind: 'render',
        ...(a.callback_url !== undefined ? { callbackUrl: a.callback_url } : {}),
        run: (rep, signal) => renderSpec(cfg, { jobId: `w_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, spec: a.spec, proxyId: a.proxy_id, quality: a.quality, ...(a.caption_font ? { brand: { captionFont: a.caption_font } } : {}) }, rep, signal),
      });
      return started as never;
    },
  );
  defineTool(
    server,
    'start_explainer',
    {
      description:
        'Render an Explainer_Spec (scenes timed to a narration) with HyperFrames as a background job, to a 16:9 video with the narration as its sound. Returns a job id at once. audio_id comes from the media server\'s prepare_audio for the narration. The result is a file in the clips folder; the media server turns it into a source.',
      input: z
        .object({
          spec: z.record(z.string(), z.unknown()),
          audio_id: z.string().regex(AUDIO_ID_RE).optional(),
          quality: z.enum(['draft', 'standard']).default('standard'),
          callback_url: callbackUrl,
        })
        .strict(),
      output: job,
    },
    async (a) => {
      const cfg = (ctx.config ?? ((c, w) => defaultConfig(ctx.env, c, w)))(clipsDir, workDir);
      validateExplainer(clipsDir, a.spec, a.audio_id); // bad input is refused now, not inside the job
      const started = ctx.jobs.start({
        scope: ctx.scope,
        folder,
        kind: 'render',
        ...(a.callback_url !== undefined ? { callbackUrl: a.callback_url } : {}),
        run: (rep, signal) => renderExplainer(cfg, { jobId: `x_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, spec: a.spec, ...(a.audio_id ? { audioId: a.audio_id } : {}), quality: a.quality }, rep, signal),
      });
      return started as never;
    },
  );
  defineTool(
    server,
    'start_story_scene',
    {
      description:
        'Render an agent-authored story scene (design 14.17, SVG/canvas/Three.js/GSAP) with HyperFrames as a background job, to a 9:16 video with the narration as its sound. Returns a job id at once. audio_id and words come from the media server\'s generate_narration for the same text this scene\'s script was written against.',
      input: z
        .object({
          scene: z.record(z.string(), z.unknown()),
          audio_id: z.string().regex(AUDIO_ID_RE),
          words: z.array(z.object({ word: z.string(), startS: z.number() })).max(2000),
          quality: z.enum(['draft', 'standard']).default('standard'),
          callback_url: callbackUrl,
        })
        .strict(),
      output: job,
    },
    async (a) => {
      const cfg = (ctx.config ?? ((c, w) => defaultConfig(ctx.env, c, w)))(clipsDir, workDir);
      validateStoryScene(clipsDir, a.scene, a.audio_id); // bad input is refused now, not inside the job
      const started = ctx.jobs.start({
        scope: ctx.scope,
        folder,
        kind: 'render',
        ...(a.callback_url !== undefined ? { callbackUrl: a.callback_url } : {}),
        run: (rep, signal) => renderStoryScene(cfg, { jobId: `y_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, scene: a.scene, audioId: a.audio_id, words: a.words, quality: a.quality }, rep, signal),
      });
      return started as never;
    },
  );
  defineTool(
    server,
    'get_job',
    { description: 'State, progress and, when done, the result of a render job.', input: z.object({ job_id: z.string().regex(JOB_ID_RE) }).strict(), output: job },
    async (a) => ctx.jobs.get(ctx.scope, folder, a.job_id) as never,
  );
  defineTool(
    server,
    'cancel_job',
    { description: 'Cancel a queued or running render. Partial files are removed.', input: z.object({ job_id: z.string().regex(JOB_ID_RE) }).strict(), output: job },
    async (a) => ctx.jobs.cancel(ctx.scope, folder, a.job_id) as never,
  );
  return server;
}
