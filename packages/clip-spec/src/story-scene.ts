/**
 * An illustrated story video (design 14.17, rewritten): the agent writes the HyperFrames composition itself — SVG,
 * canvas, Three.js, GSAP — for this one format only. This is a deliberate, scoped exception to "the agent never writes
 * free composition HTML"; everywhere else (Clip_Spec, Explainer_Spec) the agent fills a typed schema and a generator
 * writes the markup. It is safe to allow here because the render worker already runs HyperFrames sandboxed regardless
 * of who authored the composition (`--no-browser-gpu`, `PRODUCER_RESTRICT_PAGE_NETWORK=1`, a disposable per-job folder,
 * no tokens in its environment, task 33.3) and `hyperframes lint`/`check` already rejects non-deterministic or
 * malformed compositions before anything renders (render time clocks, unseeded randomness, network calls from inside
 * the page, missing `<audio>` ids, and more — see `hyperframes-core`'s determinism rules).
 *
 * What this module checks on top of that, since `lint`/`check` are about composition *correctness*, not *security*:
 * resource limits (size caps) and the narrow network/script-injection surface those checks do not police (an external
 * `<script src>`, an `<iframe>`, a literal network-call token in the agent's script). It does not re-implement anything
 * `lint`/`check` already catch.
 */
import * as z from 'zod/v4';

export const MAX_SCENE_HTML_CHARS = 60_000;
export const MAX_SCENE_SCRIPT_CHARS = 60_000;
export const MAX_STORY_SCENE_S = 180;
export const MIN_STORY_SCENE_S = 2;

export const storySceneInputSchema = z
  .object({
    v: z.literal(1).default(1),
    title: z.string().min(1).max(120),
    /** 9:16 only for now: this format is for vertical narrated shorts. */
    width: z.literal(1080).default(1080),
    height: z.literal(1920).default(1920),
    /** The body of `#root`: whatever SVG, canvas, `<div>`/CSS, or a Three.js mount point the scene needs. No `<script>` tags: scripting goes in `script`. */
    bodyHtml: z.string().min(1).max(MAX_SCENE_HTML_CHARS),
    /** The composition's own script: builds the paused GSAP timeline (`window.__timelines['story']`), Three.js scene setup, canvas drawing — whatever the visual needs. Runs once, at build time; HyperFrames drives it by seeking the timeline, never by a render-time clock. */
    script: z.string().min(1).max(MAX_SCENE_SCRIPT_CHARS),
  })
  .strict();
export type StorySceneInput = z.infer<typeof storySceneInputSchema>;

export interface StorySceneProblem {
  field: string;
  reason: string;
}

const FORBIDDEN_SCRIPT_SRC = /<script\b[^>]*\bsrc\s*=/i;
const IFRAME = /<iframe\b/i;
const EMBED_OBJECT = /<(embed|object)\b/i;
const CROSSORIGIN = /\bcrossorigin\s*=/i;
// Literal tokens for the network/storage surface `lint`'s determinism rules do not name directly (they ban render-time
// clocks and unseeded randomness; this bans the agent's script reaching outside the sandboxed page at all, belt and
// suspenders alongside PRODUCER_RESTRICT_PAGE_NETWORK). A comment or a string containing one of these words is also
// refused: simplicity over letting the one legitimate use case ("avoid fetch") slip past a crafted comment.
const NETWORK_TOKENS = /\bfetch\b|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|navigator\.sendBeacon|\bimport\s*\(|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|document\.cookie/;
const EVENT_HANDLER_ATTR = /\bon[a-z]+\s*=/i;

/**
 * Structural and resource checks only (see module docstring for why `lint`/`check` cover the rest). Every problem is
 * reported at once, so one retry can fix them. Does not know about GSAP timeline correctness, composition ids, or
 * anything `hyperframes check` already validates after this.
 */
export function checkStoryScene(input: unknown): { ok: true; scene: StorySceneInput } | { ok: false; problems: StorySceneProblem[] } {
  const parsed = storySceneInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'scene', reason: i.message })) };
  const scene = parsed.data;
  const problems: StorySceneProblem[] = [];
  if (FORBIDDEN_SCRIPT_SRC.test(scene.bodyHtml)) problems.push({ field: 'bodyHtml', reason: 'a <script src=...> is not allowed; GSAP is already loaded, write your script in the script field' });
  if (/<script\b/i.test(scene.bodyHtml)) problems.push({ field: 'bodyHtml', reason: '<script> tags go in the script field, not bodyHtml' });
  if (IFRAME.test(scene.bodyHtml)) problems.push({ field: 'bodyHtml', reason: 'an <iframe> is not allowed' });
  if (EMBED_OBJECT.test(scene.bodyHtml)) problems.push({ field: 'bodyHtml', reason: 'an <embed> or <object> is not allowed' });
  if (CROSSORIGIN.test(scene.bodyHtml)) problems.push({ field: 'bodyHtml', reason: 'crossorigin is not allowed on media; HyperFrames rejects it too' });
  if (EVENT_HANDLER_ATTR.test(scene.bodyHtml)) problems.push({ field: 'bodyHtml', reason: 'inline event handler attributes (onclick, onload, ...) are not allowed; wire behaviour from the script field instead' });
  if (NETWORK_TOKENS.test(scene.bodyHtml)) problems.push({ field: 'bodyHtml', reason: 'this looks like it reaches outside the page (network, storage, or a dynamic import); the render runs with no network and nothing to reach' });
  if (NETWORK_TOKENS.test(scene.script)) problems.push({ field: 'script', reason: 'this looks like it reaches outside the page (network, storage, or a dynamic import); the render runs with no network and nothing to reach' });
  if (/<script\b/i.test(scene.script)) problems.push({ field: 'script', reason: 'script should be plain JavaScript, not a <script> tag; the composition wraps it for you' });
  if (problems.length) return { ok: false, problems };
  return { ok: true, scene };
}

export interface StorySceneWord {
  word: string;
  startS: number;
}
export interface StorySceneAssets {
  /** Where GSAP is served from, relative to index.html. The caller copies `gsap/dist/gsap.min.js` there. */
  gsap?: string;
  /** The narration audio, relative to index.html. */
  narration: string;
  narrationDurationS: number;
  /** One entry per spoken word, for the agent's own script to read (e.g. to time captions or cues against the voice). */
  words: StorySceneWord[];
}
const n3 = (x: number) => Math.round(x * 1000) / 1000;
const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// A plain relative path or a Studio /api/ path, same shape compose.ts already trusts for footage and fonts.
const ASSET_RE = /^(?:\/api\/[A-Za-z0-9/_.-]+|[A-Za-z0-9_][A-Za-z0-9/_.-]*)$/;
function checkAsset(p: string, what: string): string {
  if (!ASSET_RE.test(p) || p.includes('..') || p.includes('//')) throw new Error(`${what} must be a plain relative path or a Studio /api/ path`);
  return p;
}

/**
 * The agent's checked scene, wrapped in the standalone-composition shell HyperFrames expects: a sized, timed `#root`
 * with `data-composition-id="story"`, the narration `<audio>` already wired with an id, GSAP already loaded, and the
 * agent's own `bodyHtml`/`script` inserted as-is (already checked by `checkStoryScene`; `hyperframes lint`/`check`
 * checks the rest after this). The agent's script builds `window.__timelines['story']`; this function never builds the
 * timeline itself; it only hands the agent's script the narration's word times as `window.__storyWords`.
 */
export function toStoryComposition(input: unknown, assets: StorySceneAssets): { files: Record<string, string>; durationS: number } {
  const checked = checkStoryScene(input);
  if (!checked.ok) throw new Error(`invalid story scene: ${checked.problems.map((p) => `${p.field} ${p.reason}`).join('; ')}`);
  const scene = checked.scene;
  const gsap = checkAsset(assets.gsap ?? 'gsap.min.js', 'gsap');
  const narration = checkAsset(assets.narration, 'narration');
  const D = n3(Math.max(MIN_STORY_SCENE_S, Math.min(MAX_STORY_SCENE_S, assets.narrationDurationS)));
  const wordsJson = JSON.stringify(assets.words.map((w) => ({ word: w.word, startS: n3(w.startS) })))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${scene.width}, height=${scene.height}" />
    <title>${escText(scene.title)}</title>
    <script src="${escText(gsap)}"></script>
    <style>
      html, body { margin: 0; background: #000; }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; background: #000; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="story" data-start="0" data-width="${scene.width}" data-height="${scene.height}" data-duration="${D}">
      <audio id="story-narration" src="${escText(narration)}" data-start="0" data-duration="${D}" data-has-audio="true" data-volume="1" data-track-index="0"></audio>
${scene.bodyHtml}
    </div>
    <script type="application/json" id="story-words">${wordsJson}</script>
    <script>
      window.__storyWords = JSON.parse(document.getElementById('story-words').textContent);
    </script>
    <script>
${scene.script}
    </script>
  </body>
</html>
`;
  return { files: { 'index.html': html }, durationS: D };
}
