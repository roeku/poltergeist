/**
 * Renders one Clip_Spec with HyperFrames (design 14.8). The spec is checked again here: this server trusts nothing it is
 * given. The composition comes from `toComposition` (escaped text only), the footage is a proxy the media server cut for this
 * workspace, and HyperFrames runs with a minimal environment (no tokens), telemetry off and page network restricted.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { checkSpec, clipSpecSchema, type ClipSpec } from '@poltergeist/clip-spec';
import { checkExplainer, EXPLAINER_LOOK_VERSION, EXPLAINER_SIZES, toExplainerComposition, type ExplainerSpec } from '@poltergeist/clip-spec/explainer';
import { toComposition, toSrt, type ComposeBrand } from '@poltergeist/clip-spec/compose';
import { checkStoryScene, toStoryComposition, type StorySceneInput, type StorySceneWord } from '@poltergeist/clip-spec/story-scene';
import { ToolError } from '@poltergeist/shared';
import type { Reporter } from './jobs.ts';
export const PROXY_ID_RE = /^proxy_[0-9a-f]{16}$/;
export const RENDER_VERSION = 1;
export interface RenderConfig {
  /** The workspace's clips folder: proxies are read from `<clips>/proxies`, results are written to `<clips>`. */
  clipsDir: string;
  /** Scratch space for per-job project folders. */
  workDir: string;
  hyperframesBin: string;
  gsapFile: string;
  /** The bundled display fonts (`packages/clip-spec/assets/fonts`), copied into every explainer project. */
  fontsDir: string;
  timeoutMs: number;
  workers: string;
  /** `lint` (fast, no browser) or `check` (opens Chrome) before rendering. */
  precheck: 'lint' | 'check';
  env: NodeJS.ProcessEnv;
}
export interface RenderInput {
  jobId: string;
  spec: unknown;
  proxyId: string;
  quality: 'draft' | 'standard';
  brand?: ComposeBrand;
}
const QUALITY = { draft: 'draft', standard: 'looks' } as const;
export function defaultConfig(env: NodeJS.ProcessEnv, clipsDir: string, workDir: string): RenderConfig {
  const require = createRequire(import.meta.url);
  const bin = env.HYPERFRAMES_BIN || join(dirname(dirname(require.resolve('hyperframes/package.json'))), '.bin', 'hyperframes');
  return {
    clipsDir,
    workDir,
    hyperframesBin: bin,
    gsapFile: require.resolve('gsap/dist/gsap.min.js'),
    fontsDir: join(dirname(require.resolve('@poltergeist/clip-spec/package.json')), 'assets', 'fonts'),
    timeoutMs: Number(env.POLTERGEIST_RENDER_TIMEOUT_MS) || 10 * 60_000,
    workers: env.POLTERGEIST_HF_WORKERS || 'auto',
    precheck: env.POLTERGEIST_HF_PRECHECK === 'check' ? 'check' : 'lint',
    env,
  };
}
/** Only what HyperFrames needs. Tokens and keys in this server's environment never reach it or the browser it starts. */
export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keep = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'FFMPEG_BIN', 'FFPROBE_BIN', 'PUPPETEER_EXECUTABLE_PATH', 'PRODUCER_HEADLESS_SHELL_PATH', 'XDG_CACHE_HOME'];
  const out: NodeJS.ProcessEnv = {};
  for (const k of keep) if (env[k]) out[k] = env[k];
  return { ...out, HYPERFRAMES_NO_TELEMETRY: '1', DO_NOT_TRACK: '1', PRODUCER_RESTRICT_PAGE_NETWORK: '1', CI: '1' };
}
function inside(p: string, root: string): boolean {
  return p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);
}
/** The proxy file and where the clip's first frame sits in it, read from the sidecar the media server wrote. */
export function resolveProxy(clipsDir: string, proxyId: string): { file: string; mediaStartS: number } {
  if (!PROXY_ID_RE.test(proxyId)) throw new ToolError('INVALID_INPUT', 'Invalid proxy id', { fields: [{ field: 'proxy_id', reason: 'must look like proxy_<16 hex>' }] });
  const root = join(clipsDir, 'proxies');
  const file = join(root, `${proxyId}.mp4`);
  let real: string;
  try {
    real = realpathSync(file);
  } catch {
    throw new ToolError('NOT_FOUND', 'That proxy does not exist. Make it again with make_proxy.', { proxy_id: proxyId });
  }
  if (!inside(real, realpathSync(root))) throw new ToolError('INVALID_INPUT', 'Invalid proxy id', { fields: [{ field: 'proxy_id', reason: 'outside the proxies folder' }] });
  let meta: { media_start_s?: unknown; video_id?: unknown } = {};
  try {
    meta = JSON.parse(readFileSync(join(root, `${proxyId}.json`), 'utf8')) as typeof meta;
  } catch {
    throw new ToolError('NOT_FOUND', 'That proxy has no description file. Make it again with make_proxy.', { proxy_id: proxyId });
  }
  const m = Number(meta.media_start_s);
  if (!Number.isFinite(m) || m < 0 || m > 3600) throw new ToolError('INTERNAL_ERROR', 'The proxy description is damaged');
  return { file: real, mediaStartS: m };
}
export function specHash(spec: ClipSpec, quality: string, brand: unknown): string {
  return createHash('sha256').update(JSON.stringify({ v: RENDER_VERSION, spec, quality, brand: brand ?? null })).digest('hex').slice(0, 16);
}
interface Ran {
  code: number | null;
  signal: NodeJS.Signals | null;
  out: string;
  timedOut: boolean;
  aborted: boolean;
}
/** Runs a command with an argument array (never a shell). SIGTERM on timeout or cancel, SIGKILL if it ignores that. */
export function run(cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; signal: AbortSignal; onLine?: (l: string) => void; killAfterMs?: number }): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '';
    let timedOut = false;
    let aborted = false;
    let killer: NodeJS.Timeout | undefined;
    const kill = (sig: NodeJS.Signals) => {
      try {
        if (child.pid) process.kill(-child.pid, sig); // the whole group: HyperFrames starts Chrome and ffmpeg
      } catch {
        // already gone
      }
    };
    const stop = () => {
      kill('SIGTERM');
      killer ??= setTimeout(() => kill('SIGKILL'), opts.killAfterMs ?? 5000);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, opts.timeoutMs);
    const onAbort = () => {
      aborted = true;
      stop();
    };
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener('abort', onAbort, { once: true });
    let buf = '';
    const feed = (d: Buffer) => {
      const s = d.toString();
      if (out.length < 20_000) out += s;
      else out = out.slice(-20_000) + s.slice(0, 2000);
      if (opts.onLine) {
        buf += s;
        let i;
        while ((i = buf.search(/[\r\n]/)) >= 0) {
          opts.onLine(buf.slice(0, i));
          buf = buf.slice(i + 1);
        }
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (e) => {
      clearTimeout(timer);
      if (killer) clearTimeout(killer);
      reject(e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (killer) clearTimeout(killer);
      opts.signal.removeEventListener('abort', onAbort);
      resolve({ code, signal, out, timedOut, aborted });
    });
  });
}
const ESC = String.fromCharCode(27);
const tail = (s: string) => s.split(ESC).map((part, i) => (i === 0 ? part : part.replace(/^\[[0-9;]*m/, ''))).join('').split('\n').filter(Boolean).slice(-12);
/** Everything that can be refused without rendering: the spec and the proxy. Called when a job starts, so bad input fails at once. */
export function validateRender(clipsDir: string, specIn: unknown, proxyId: string): { spec: ClipSpec; proxy: { file: string; mediaStartS: number } } {
  const parsed = clipSpecSchema.safeParse(specIn);
  if (!parsed.success) throw new ToolError('INVALID_INPUT', 'The Clip_Spec is not valid', { fields: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'spec', reason: i.message })) });
  const problems = checkSpec(parsed.data);
  if (problems.length) throw new ToolError('INVALID_INPUT', 'The Clip_Spec does not pass its checks', { fields: problems });
  return { spec: parsed.data, proxy: resolveProxy(clipsDir, proxyId) };
}
/** Lints (or checks) the project in `work`, then renders it to `work/out.mp4`. Throws a ToolError with what HyperFrames said when it fails. */
async function hyperframesRender(cfg: RenderConfig, work: string, fps: number, quality: 'draft' | 'standard', what: string, rep: Reporter, signal: AbortSignal): Promise<void> {
    const env = childEnv(cfg.env);
    const pre = await run(cfg.hyperframesBin, [cfg.precheck, '--json'], { cwd: work, env, timeoutMs: Math.min(cfg.timeoutMs, 120_000), signal });
    if (pre.aborted) throw new DOMException('cancelled', 'AbortError');
    type Report = { ok?: boolean; findings?: unknown[]; errorCount?: number };
    let report = null as Report | null;
    try {
      report = JSON.parse(pre.out.slice(pre.out.indexOf('{'))) as Report;
    } catch {
      report = null;
    }
    if (pre.timedOut || !report || report.ok === false || (report.errorCount ?? 0) > 0) {
      throw new ToolError('RENDER_FAILED', `HyperFrames ${cfg.precheck} found problems with this ${what}`, { stage: cfg.precheck, timed_out: pre.timedOut, findings: (report?.findings ?? []).slice(0, 10), output_tail: report ? undefined : tail(pre.out) });
    }
    rep.progress(0.08, 'Rendering with HyperFrames');
    const r = await run(
      cfg.hyperframesBin,
      ['render', '--output', 'out.mp4', '--fps', String(fps), '--quality', QUALITY[quality], '--workers', cfg.workers, '--no-browser-gpu', '--quiet'],
      {
        cwd: work,
        env,
        timeoutMs: cfg.timeoutMs,
        signal,
        onLine: (line) => {
          const m = /(\d{1,3})\s*%/.exec(line);
          if (m) rep.progress(0.08 + 0.9 * Math.min(1, Number(m[1]) / 100));
        },
      },
    );
    if (r.aborted) throw new DOMException('cancelled', 'AbortError');
    if (r.timedOut) throw new ToolError('RENDER_FAILED', `The render took longer than ${Math.round(cfg.timeoutMs / 60000)} minutes and was stopped`, { stage: 'render', timed_out: true });
    if (r.code !== 0 || !existsSync(join(work, 'out.mp4'))) throw new ToolError('RENDER_FAILED', `HyperFrames could not render this ${what}`, { stage: 'render', exit_code: r.code, output_tail: tail(r.out) });
}
export async function renderSpec(cfg: RenderConfig, input: RenderInput, rep: Reporter, signal: AbortSignal): Promise<Record<string, unknown>> {
  const { spec, proxy } = validateRender(cfg.clipsDir, input.spec, input.proxyId);
  const id = specHash(spec, input.quality, input.brand);
  const clipId = `clip_${id}`;
  const final = join(cfg.clipsDir, `${clipId}.mp4`);
  const metaPath = join(cfg.clipsDir, `${clipId}.json`);
  if (existsSync(final) && existsSync(metaPath) && statSync(final).size > 0) return { ...(JSON.parse(readFileSync(metaPath, 'utf8')) as object), cached: true };
  const work = join(cfg.workDir, input.jobId);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const tmpOut = join(cfg.clipsDir, `${clipId}.tmp.mp4`);
  try {
    rep.progress(0.02, 'Preparing the project');
    const comp = toComposition(spec, { video: 'footage.mp4', gsap: 'gsap.min.js', mediaStartS: proxy.mediaStartS, ...(input.brand ? { brand: input.brand } : {}) });
    writeFileSync(join(work, 'index.html'), comp.files['index.html']!, { mode: 0o600 });
    copyFileSync(cfg.gsapFile, join(work, 'gsap.min.js'));
    try {
      linkSync(proxy.file, join(work, 'footage.mp4'));
    } catch {
      copyFileSync(proxy.file, join(work, 'footage.mp4')); // another disk
    }
    await hyperframesRender(cfg, work, spec.output.fps, input.quality, 'clip', rep, signal);
    mkdirSync(cfg.clipsDir, { recursive: true });
    renameSync(join(work, 'out.mp4'), tmpOut);
    renameSync(tmpOut, final);
    const srt = toSrt(spec);
    const srtPath = srt ? join(cfg.clipsDir, `${clipId}.srt`) : null;
    if (srtPath) writeFileSync(srtPath, srt, { mode: 0o600 });
    const result = {
      type: 'clip', clip_id: clipId, video_id: spec.source.videoId, transcript_id: null, title: spec.title ?? null, path: final, srt_path: srtPath,
      duration_s: Math.round((spec.range.endS - spec.range.startS) * 1000) / 1000, size_bytes: statSync(final).size, width: spec.output.width, height: spec.output.height,
      start_s: spec.range.startS, end_s: spec.range.endS, reframe_requested: spec.reframe.mode, reframe_used: spec.reframe.mode,
      caption_cues: spec.captions.enabled ? spec.captions.words.length : 0, profile: spec.output.profile, notes: [`Rendered with HyperFrames from revision ${spec.rev} of the clip spec.`],
      layout: 'single', second_video_id: null, volume: 1, second_volume: null, split: null, quality: input.quality, renderer: 'hyperframes', spec_clip_id: spec.clipId, spec_rev: spec.rev,
    };
    writeFileSync(metaPath, JSON.stringify(result), { mode: 0o600 });
    rep.progress(1, 'Done');
    return { ...result, cached: false };
  } finally {
    // Partial output must never survive a failure or cancellation (Req 7.11).
    rmSync(tmpOut, { force: true });
    rmSync(work, { recursive: true, force: true });
  }
}

export const AUDIO_ID_RE = /^audio_[0-9a-f]{16}$/;
/** The prepared narration (AAC the media server made with `prepare_audio`) and its length, from the sidecar next to it. */
export function resolveAudio(clipsDir: string, audioId: string): { file: string; durationS: number } {
  if (!AUDIO_ID_RE.test(audioId)) throw new ToolError('INVALID_INPUT', 'Invalid audio id', { fields: [{ field: 'audio_id', reason: 'must look like audio_<16 hex>' }] });
  const root = join(clipsDir, 'proxies');
  let real: string;
  try {
    real = realpathSync(join(root, `${audioId}.m4a`));
  } catch {
    throw new ToolError('NOT_FOUND', 'That audio does not exist. Make it again with prepare_audio.', { audio_id: audioId });
  }
  if (!inside(real, realpathSync(root))) throw new ToolError('INVALID_INPUT', 'Invalid audio id', { fields: [{ field: 'audio_id', reason: 'outside the proxies folder' }] });
  let meta: { duration_s?: unknown } = {};
  try {
    meta = JSON.parse(readFileSync(join(root, `${audioId}.json`), 'utf8')) as typeof meta;
  } catch {
    throw new ToolError('NOT_FOUND', 'That audio has no description file. Make it again with prepare_audio.', { audio_id: audioId });
  }
  const d = Number(meta.duration_s);
  if (!Number.isFinite(d) || d <= 0 || d > 3600) throw new ToolError('INTERNAL_ERROR', 'The audio description is damaged');
  return { file: real, durationS: d };
}
export interface ExplainerInput {
  jobId: string;
  spec: unknown;
  audioId?: string;
  quality: 'draft' | 'standard';
}
/** Everything that can be refused without rendering: the spec, and the audio when it must match the narration's length. */
export function validateExplainer(clipsDir: string, specIn: unknown, audioId?: string): { spec: ExplainerSpec; durationS: number; audio: { file: string; durationS: number } | null } {
  const checked = checkExplainer(specIn);
  if (!checked.ok) throw new ToolError('INVALID_INPUT', 'The Explainer_Spec does not pass its checks', { fields: checked.problems });
  const audio = audioId ? resolveAudio(clipsDir, audioId) : null;
  if (checked.spec.narrationS !== undefined && !audio) throw new ToolError('INVALID_INPUT', 'This spec is timed to a narration, so it needs the narration audio', { fields: [{ field: 'audio_id', reason: 'required' }] });
  if (audio && checked.spec.narrationS !== undefined && Math.abs(audio.durationS - checked.spec.narrationS) > 1) {
    throw new ToolError('INVALID_INPUT', 'The narration audio and the spec differ in length', { fields: [{ field: 'audio_id', reason: `audio is ${audio.durationS.toFixed(1)} s, the spec is timed to ${checked.spec.narrationS.toFixed(1)} s` }] });
  }
  return { spec: checked.spec, durationS: checked.durationS, audio };
}
/** Renders an Explainer_Spec (with the narration as its sound) to `explainer_<id>.mp4` in the clips folder. */
export async function renderExplainer(cfg: RenderConfig, input: ExplainerInput, rep: Reporter, signal: AbortSignal): Promise<Record<string, unknown>> {
  const { spec, durationS, audio } = validateExplainer(cfg.clipsDir, input.spec, input.audioId);
  const id = createHash('sha256').update(JSON.stringify({ v: RENDER_VERSION, kind: 'explainer', look: EXPLAINER_LOOK_VERSION, spec, audio: input.audioId ?? null, quality: input.quality })).digest('hex').slice(0, 16);
  const explainerId = `explainer_${id}`;
  const final = join(cfg.clipsDir, `${explainerId}.mp4`);
  const metaPath = join(cfg.clipsDir, `${explainerId}.json`);
  if (existsSync(final) && existsSync(metaPath) && statSync(final).size > 0) return { ...(JSON.parse(readFileSync(metaPath, 'utf8')) as object), cached: true };
  const work = join(cfg.workDir, input.jobId);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const tmpOut = join(cfg.clipsDir, `${explainerId}.tmp.mp4`);
  try {
    rep.progress(0.02, 'Preparing the project');
    const comp = toExplainerComposition(spec, { gsap: 'gsap.min.js', ...(audio ? { narration: 'narration.m4a' } : {}) });
    writeFileSync(join(work, 'index.html'), comp.files['index.html']!, { mode: 0o600 });
    copyFileSync(cfg.gsapFile, join(work, 'gsap.min.js'));
    cpSync(cfg.fontsDir, join(work, 'fonts'), { recursive: true, filter: (src) => !src.endsWith('.txt') });
    if (audio) {
      try {
        linkSync(audio.file, join(work, 'narration.m4a'));
      } catch {
        copyFileSync(audio.file, join(work, 'narration.m4a'));
      }
    }
    await hyperframesRender(cfg, work, 30, input.quality, 'explainer', rep, signal);
    mkdirSync(cfg.clipsDir, { recursive: true });
    renameSync(join(work, 'out.mp4'), tmpOut);
    renameSync(tmpOut, final);
    const size = EXPLAINER_SIZES[spec.aspect];
    const result = {
      type: 'explainer', explainer_id: explainerId, title: spec.title, path: final, duration_s: Math.round(durationS * 1000) / 1000, size_bytes: statSync(final).size,
      width: size.width, height: size.height, scenes: spec.scenes.length, narrated: audio !== null, quality: input.quality, renderer: 'hyperframes',
      notes: [`Rendered with HyperFrames from ${spec.scenes.length} scenes${audio ? ', timed to the narration' : ''}.`],
    };
    writeFileSync(metaPath, JSON.stringify(result), { mode: 0o600 });
    rep.progress(1, 'Done');
    return { ...result, cached: false };
  } finally {
    rmSync(tmpOut, { force: true });
    rmSync(work, { recursive: true, force: true });
  }
}

export interface StorySceneRenderInput {
  jobId: string;
  scene: unknown;
  audioId: string;
  words: StorySceneWord[];
  quality: 'draft' | 'standard';
}
/**
 * Everything that can be refused without rendering: the scene (structural checks only, see `story-scene.ts`'s module
 * docstring for why that is enough) and the narration audio, which must exist (unlike Explainer, a story scene is
 * always narrated: ElevenLabs is this format's narration, not an optional extra).
 */
export function validateStoryScene(clipsDir: string, sceneIn: unknown, audioId: string): { scene: StorySceneInput; audio: { file: string; durationS: number } } {
  const checked = checkStoryScene(sceneIn);
  if (!checked.ok) throw new ToolError('INVALID_INPUT', 'This story scene does not pass its checks', { fields: checked.problems });
  const audio = resolveAudio(clipsDir, audioId);
  return { scene: checked.scene, audio };
}
/** Renders an agent-authored story scene (design 14.17), with the narration as its sound, to `story_<id>.mp4`. */
export async function renderStoryScene(cfg: RenderConfig, input: StorySceneRenderInput, rep: Reporter, signal: AbortSignal): Promise<Record<string, unknown>> {
  const { scene, audio } = validateStoryScene(cfg.clipsDir, input.scene, input.audioId);
  const id = createHash('sha256').update(JSON.stringify({ v: RENDER_VERSION, kind: 'story_scene', scene, audio: input.audioId, words: input.words, quality: input.quality })).digest('hex').slice(0, 16);
  const storyId = `story_${id}`;
  const final = join(cfg.clipsDir, `${storyId}.mp4`);
  const metaPath = join(cfg.clipsDir, `${storyId}.json`);
  if (existsSync(final) && existsSync(metaPath) && statSync(final).size > 0) return { ...(JSON.parse(readFileSync(metaPath, 'utf8')) as object), cached: true };
  const work = join(cfg.workDir, input.jobId);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const tmpOut = join(cfg.clipsDir, `${storyId}.tmp.mp4`);
  try {
    rep.progress(0.02, 'Preparing the project');
    const comp = toStoryComposition(scene, { gsap: 'gsap.min.js', narration: 'narration.m4a', narrationDurationS: audio.durationS, words: input.words });
    writeFileSync(join(work, 'index.html'), comp.files['index.html']!, { mode: 0o600 });
    copyFileSync(cfg.gsapFile, join(work, 'gsap.min.js'));
    try {
      linkSync(audio.file, join(work, 'narration.m4a'));
    } catch {
      copyFileSync(audio.file, join(work, 'narration.m4a'));
    }
    await hyperframesRender(cfg, work, 30, input.quality, 'story scene', rep, signal);
    mkdirSync(cfg.clipsDir, { recursive: true });
    renameSync(join(work, 'out.mp4'), tmpOut);
    renameSync(tmpOut, final);
    const result = {
      type: 'clip', clip_id: storyId, video_id: null, transcript_id: null, title: scene.title, path: final, srt_path: null,
      duration_s: Math.round(comp.durationS * 1000) / 1000, size_bytes: statSync(final).size, width: scene.width, height: scene.height,
      start_s: 0, end_s: Math.round(comp.durationS * 1000) / 1000, reframe_requested: 'none', reframe_used: 'none', caption_cues: 0,
      profile: 'default', quality: input.quality, renderer: 'hyperframes', layout: 'single', second_video_id: null, volume: 1, second_volume: null, split: null,
      notes: ['Rendered with HyperFrames from an agent-authored composition, timed to the narration.'],
    };
    writeFileSync(metaPath, JSON.stringify(result), { mode: 0o600 });
    rep.progress(1, 'Done');
    return { ...result, cached: false };
  } finally {
    rmSync(tmpOut, { force: true });
    rmSync(work, { recursive: true, force: true });
  }
}
