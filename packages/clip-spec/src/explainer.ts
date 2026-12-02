/**
 * Explainer_Spec (item 2d): a text-led explainer video from a script, a topic or a narration, as structured scenes. The agent
 * writes the scenes (never markup); `toExplainerComposition` turns them into a HyperFrames project that the render worker renders.
 *
 * With a narration, each scene carries a `cue` (the words the narrator says where the scene begins). `alignExplainer`
 * (narration.ts) turns the cues into `startS` and `revealS` from the transcript's word timings, so a scene starts on the word
 * that introduces it and its own words appear as they are spoken.
 *
 * The look is deliberate: a flat colour field that changes per scene, very large display type for the key words, a layout per
 * scene kind that is aligned to an edge (never everything centred), hard cuts and words that pop on when spoken. There is no
 * glow, bloom, gradient or particle effect, and nothing slides up and fades in.
 *
 * Every word travels in one escaped JSON block and goes on the page with `textContent`, like the clip generator.
 */
import * as z from 'zod/v4';
import { safeJson } from './compose.ts';
import { SAFE_FONTS } from './brand.ts';
export const EXPLAINER_SIZES = { '16:9': { width: 1920, height: 1080 }, '9:16': { width: 1080, height: 1920 }, '1:1': { width: 1080, height: 1080 } } as const;
/** Bump when the generated look changes, so a cached render of the same scenes is not served. */
export const EXPLAINER_LOOK_VERSION = 2;
export const MAX_SCENES = 90;
export const MAX_EXPLAINER_S = 300;
/** Narrated scenes may be this short: a new layout every 2 to 4 s is the aim, 1.2 s is the floor. */
export const MIN_NARRATED_SCENE_S = 1.2;
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour like #ffcc00');
const noControl = (s: string) => ![...s].some((c) => c.charCodeAt(0) < 32 && c !== '\n');
const line = (max: number) => z.string().trim().min(1).max(max).refine(noControl, 'no control characters');
const dur = z.number().min(1.5).max(30).optional().describe('Seconds. Leave out to time it from the number of words');
/** What every scene may carry. `startS` and `revealS` are set by `alignExplainer` from the transcript; anything the model puts there is replaced. */
const common = {
  cue: line(160).optional().describe('With a narration: the first words the narrator says where this scene begins, copied from the transcript'),
  startS: z.number().min(0).max(MAX_EXPLAINER_S).optional(),
  revealS: z.array(z.number().min(0).max(MAX_EXPLAINER_S)).max(120).optional(),
};
export const sceneSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('title'), title: line(80), subtitle: line(120).optional(), durationS: dur, ...common }).strict(),
  z.object({ kind: z.literal('statement'), text: line(140), emphasis: line(28).optional().describe('The key word or phrase from text, shown huge'), durationS: dur, ...common }).strict(),
  z.object({ kind: z.literal('steps'), heading: line(80).optional(), steps: z.array(line(80)).min(2).max(6), durationS: dur, ...common }).strict(),
  z.object({ kind: z.literal('number'), value: z.number().finite().min(-1e12).max(1e12), decimals: z.number().int().min(0).max(3).default(0), prefix: line(6).optional(), suffix: line(12).optional(), label: line(100), durationS: dur, ...common }).strict(),
  z.object({ kind: z.literal('contrast'), wrong: line(100), right: line(100), durationS: dur, ...common }).strict(),
  z.object({ kind: z.literal('quote'), text: line(200), source: line(80).optional(), durationS: dur, ...common }).strict(),
]);
export type Scene = z.infer<typeof sceneSchema>;
/** Flat colour fields that take turns, one per scene, and an accent for the small flat shapes. Warm and bright on purpose. */
export const DEFAULT_PALETTE = { fields: ['#ffd23f', '#f4efe6', '#ff5a36', '#1f9d6b'], accent: '#111111' } as const;
export const explainerSchema = z
  .object({
    v: z.literal(1),
    title: line(120),
    aspect: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
    scenes: z.array(sceneSchema).min(1).max(MAX_SCENES),
    palette: z
      .object({ fields: z.array(hex).min(1).max(6).default([...DEFAULT_PALETTE.fields]), accent: hex.default(DEFAULT_PALETTE.accent) })
      .strict()
      .default({ fields: [...DEFAULT_PALETTE.fields], accent: DEFAULT_PALETTE.accent }),
    font: z.enum(SAFE_FONTS).optional().describe("A brand font: used for all type instead of Archivo Black and League Gothic"),
    /** Length of the narration in seconds. Set by `alignExplainer`; the video is exactly this long. */
    narrationS: z.number().min(1).max(MAX_EXPLAINER_S).optional(),
  })
  .strict();
export type ExplainerSpec = z.infer<typeof explainerSchema>;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const n3 = (x: number) => Math.round(x * 1000) / 1000;
/** Every word a scene shows, in reading order. `revealS` has one time per entry. The generator splits text exactly like this. */
export function displayWords(s: Scene): string[] {
  switch (s.kind) {
    case 'title':
      return [...words(s.title), ...words(s.subtitle ?? '')];
    case 'statement':
      return words(s.text);
    case 'steps':
      return [...words(s.heading ?? ''), ...s.steps.flatMap(words)];
    case 'number':
      return words(s.label);
    case 'contrast':
      return [...words(s.wrong), ...words(s.right)];
    case 'quote':
      return [...words(s.text), ...words(s.source ?? '')];
  }
}
/** Text-led pacing used when there is no narration: 0.5 s plus 0.3 s a word, with room for each step to appear, never under 2.5 s. */
export function sceneSeconds(s: Scene): number {
  if (s.durationS) return s.durationS;
  const n = displayWords(s).length + (s.kind === 'steps' ? s.steps.length * 2 : s.kind === 'number' ? 4 : s.kind === 'contrast' ? 3 : 0);
  return Math.round(Math.max(2.5, Math.min(30, 0.8 + 0.3 * n + 0.8)) * 10) / 10;
}
export interface Timed {
  scene: Scene;
  start: number;
  duration: number;
}
/** True when every scene has a start time from the narration. */
export const isNarrated = (spec: ExplainerSpec) => spec.narrationS !== undefined && spec.scenes.every((s) => s.startS !== undefined);
export function timeline(spec: ExplainerSpec): { scenes: Timed[]; durationS: number } {
  if (isNarrated(spec)) {
    const end = spec.narrationS!;
    const scenes = spec.scenes.map((scene, i) => {
      const start = n3(scene.startS!);
      const next = i + 1 < spec.scenes.length ? spec.scenes[i + 1]!.startS! : end;
      return { scene, start, duration: n3(Math.max(0.1, next - start)) };
    });
    return { scenes, durationS: n3(end) };
  }
  let t = 0;
  const scenes = spec.scenes.map((scene) => {
    const d = sceneSeconds(scene);
    const out = { scene, start: n3(t), duration: d };
    t += d;
    return out;
  });
  return { scenes, durationS: n3(t) };
}
export interface ExplainerProblem {
  field: string;
  reason: string;
}
/** Parses and checks a spec from the model. Returns the spec or what is wrong with it, the way applyOps does. */
export function checkExplainer(input: unknown): { ok: true; spec: ExplainerSpec; durationS: number } | { ok: false; problems: ExplainerProblem[] } {
  const p = explainerSchema.safeParse(input);
  if (!p.success) return { ok: false, problems: p.error.issues.map((i) => ({ field: i.path.join('.') || 'spec', reason: i.message })) };
  const problems: ExplainerProblem[] = [];
  const timed = p.data.scenes.filter((s) => s.startS !== undefined).length;
  if (timed > 0 && timed < p.data.scenes.length) problems.push({ field: 'scenes', reason: 'either every scene has a start time or none does' });
  if (timed === p.data.scenes.length && p.data.narrationS === undefined) problems.push({ field: 'narrationS', reason: 'needed when scenes have start times' });
  for (const [i, s] of p.data.scenes.entries()) {
    if (s.kind === 'statement' && s.emphasis && !s.text.toLowerCase().includes(s.emphasis.toLowerCase())) problems.push({ field: `scenes.${i}.emphasis`, reason: 'must be a word or phrase that appears in text' });
    if (s.revealS && s.revealS.length !== displayWords(s).length) problems.push({ field: `scenes.${i}.revealS`, reason: `needs ${displayWords(s).length} times, one per word shown` });
    if (timed === p.data.scenes.length) {
      if (i === 0 && s.startS !== 0) problems.push({ field: 'scenes.0.startS', reason: 'the first scene starts at 0' });
      const next = p.data.scenes[i + 1]?.startS ?? p.data.narrationS ?? 0;
      if (i > 0 && s.startS! <= p.data.scenes[i - 1]!.startS!) problems.push({ field: `scenes.${i}.startS`, reason: 'must come after the previous scene' });
      if (next - s.startS! < MIN_NARRATED_SCENE_S - 1e-6) problems.push({ field: `scenes.${i}`, reason: `lasts ${n3(next - s.startS!)} s; at least ${MIN_NARRATED_SCENE_S} s` });
    }
  }
  const { durationS } = timeline(p.data);
  if (durationS > MAX_EXPLAINER_S) problems.push({ field: 'scenes', reason: `the video would be ${Math.round(durationS)} s; the limit is ${MAX_EXPLAINER_S} s` });
  return problems.length ? { ok: false, problems } : { ok: true, spec: p.data, durationS };
}
// ---------------------------------------------------------------------------------------------------------------------
// Look
// ---------------------------------------------------------------------------------------------------------------------
const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export function luminance(h: string): number {
  const v = [1, 3, 5].map((i) => lin(parseInt(h.slice(i, i + 2), 16) / 255));
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
}
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}
export const INK = '#111111';
export const PAPER = '#fffdf5';
/** The text colour that reads best on a field. */
export const inkOn = (field: string) => (contrastRatio(field, INK) >= contrastRatio(field, PAPER) ? INK : PAPER);
export const DISPLAY_FONT = 'League Gothic';
export const BLACK_FONT = 'Archivo Black';
/** Font files the generated project loads, relative to the project folder. The render worker copies `assets/fonts/` there. */
export const EXPLAINER_FONT_FILES = { [DISPLAY_FONT]: 'fonts/LeagueGothic-Regular.ttf', [BLACK_FONT]: 'fonts/ArchivoBlack-Regular.ttf' } as const;
/** Sizes as a share of U, the frame's short side measured as 16:9 (1080 px for 1920x1080 and 607 for 1080x1920). */
export const HERO_MIN = 0.15;
export const BODY = 0.078;
export const SMALL = 0.07;
const HERO_MAX = { title: 0.3, statement: 0.28, number: 0.3, contrast: 0.22, quote: 0.3 } as const;
/** Impact has no font file the renderer can load, so it stands for the bundled display fonts; every other built-in family is used as it is. */
export const brandFontOf = (spec: Pick<ExplainerSpec, 'font'>) => (spec.font && spec.font !== 'Impact' ? spec.font : undefined);
export const unit = (w: number, h: number) => Math.min(h, (w * 9) / 16);
/** Width of one character as a share of the font size, upper case. League Gothic is narrow; a brand font is assumed wide. */
const CHAR_W = { display: 0.42, brand: 0.64 } as const;
/** The key words' size: as large as fits in two lines of the box, between 15% and the kind's maximum of the frame height. */
export function heroSize(text: string, boxW: number, u: number, kind: keyof typeof HERO_MAX, brandFont: boolean): number {
  const fit = (boxW * 2) / (Math.max(1, text.length) * (brandFont ? CHAR_W.brand : CHAR_W.display) * 1.05);
  return Math.round(Math.min(HERO_MAX[kind] * u, Math.max(HERO_MIN * u, fit)));
}
/** The word that is shown huge when a statement has no `emphasis`: its longest word. */
export function heroOf(text: string, emphasis?: string): { pre: string; hero: string; post: string } {
  const at = emphasis ? text.toLowerCase().indexOf(emphasis.toLowerCase()) : -1;
  if (emphasis && at >= 0) {
    // Snap to whole words, so the three parts hold exactly the words `displayWords` lists ("bed" in "bed." takes its full stop).
    let a = at;
    while (a > 0 && !/\s/.test(text[a - 1]!)) a--;
    let b = at + emphasis.length;
    while (b < text.length && !/\s/.test(text[b]!)) b++;
    return { pre: text.slice(0, a).trim(), hero: text.slice(a, b).trim(), post: text.slice(b).trim() };
  }
  const ws = words(text);
  let best = 0;
  ws.forEach((w, i) => {
    if (w.length > ws[best]!.length) best = i;
  });
  return { pre: ws.slice(0, best).join(' '), hero: ws[best] ?? text, post: ws.slice(best + 1).join(' ') };
}
export interface SceneLook {
  field: string;
  ink: string;
  /** The colour of the flat shapes and big numerals: the accent when it stands apart from the field, else the ink. */
  shape: string;
  shapeInk: string;
  /** Colour of the huge words: the accent when it reads clearly on the field, else the ink. */
  heroColor: string;
  /** 0 bottom-left, 1 top-right, 2 left and middle. */
  layout: 0 | 1 | 2;
  u: number;
  hero: number;
  body: number;
  small: number;
  /** Reveal time per shown word (absolute seconds). */
  reveal: number[];
}
/** Colours, layout and sizes for every scene. Pure, so the look can be tested without a browser. */
export function looks(spec: ExplainerSpec): SceneLook[] {
  const { width: W, height: H } = EXPLAINER_SIZES[spec.aspect];
  const u = unit(W, H);
  const boxW = W * (H > W ? 0.86 : 0.8);
  const brand = brandFontOf(spec) !== undefined;
  const { scenes } = timeline(spec);
  const kindShift: Record<Scene['kind'], number> = { title: 0, statement: 1, steps: 2, number: 1, contrast: 2, quote: 0 };
  let prev = -1;
  return scenes.map((t, i) => {
    const s = t.scene;
    const field = spec.palette.fields[i % spec.palette.fields.length]!;
    const ink = inkOn(field);
    const shape = contrastRatio(spec.palette.accent, field) >= 2 ? spec.palette.accent : ink;
    let layout = ((i + kindShift[s.kind]) % 3) as 0 | 1 | 2;
    if (layout === prev) layout = ((layout + 1) % 3) as 0 | 1 | 2;
    prev = layout;
    const heroText = s.kind === 'title' ? s.title : s.kind === 'statement' ? heroOf(s.text, s.emphasis).hero : s.kind === 'number' ? `${s.prefix ?? ''}${Math.abs(s.value).toLocaleString('en-US', { minimumFractionDigits: s.decimals, maximumFractionDigits: s.decimals })}${s.suffix ?? ''}` : s.kind === 'contrast' ? s.right : s.kind === 'quote' ? '“' : '';
    const kind = s.kind === 'steps' ? 'contrast' : s.kind;
    const hero = heroSize(heroText, boxW, u, kind, brand);
    const dw = displayWords(s);
    const given = s.revealS && s.revealS.length === dw.length ? s.revealS : null;
    const step = Math.min(0.4, (t.duration * 0.6) / Math.max(1, dw.length));
    const reveal = dw.map((_, k) => n3(Math.min(t.start + t.duration - 0.25, given ? given[k]! : t.start + 0.15 + k * step)));
    return { field, ink, shape, shapeInk: inkOn(shape), heroColor: contrastRatio(spec.palette.accent, field) >= 4.5 ? spec.palette.accent : ink, layout, u, hero, body: Math.round(BODY * u), small: Math.round(SMALL * u), reveal };
  });
}
// ---------------------------------------------------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------------------------------------------------
export interface ExplainerAssets {
  gsap?: string;
  /** Narration the user recorded (a project-relative audio file), played from the start. */
  narration?: string;
  /** A music bed (project-relative), at a low level under the narration. */
  music?: string;
  musicVolume?: number;
}
const ASSET_RE = /^[A-Za-z0-9_][A-Za-z0-9/_.-]*$/;
const asset = (p: string, what: string) => {
  if (!ASSET_RE.test(p) || p.includes('..') || p.includes('//')) throw new Error(`${what} must be a plain relative path`);
  return p;
};
/**
 * The HyperFrames project for an explainer: one root composition, one timed block per scene, text from the JSON block with
 * `textContent`, a paused GSAP timeline, no network, no timers, no randomness.
 */
export function toExplainerComposition(input: ExplainerSpec, assets: ExplainerAssets = {}): { files: Record<string, string>; durationS: number } {
  const checked = checkExplainer(input);
  if (!checked.ok) throw new Error(`invalid Explainer_Spec: ${checked.problems.map((p) => `${p.field} ${p.reason}`).join('; ')}`);
  const spec = checked.spec;
  const { width: W, height: H } = EXPLAINER_SIZES[spec.aspect];
  const gsap = asset(assets.gsap ?? 'gsap.min.js', 'gsap');
  const narration = assets.narration ? asset(assets.narration, 'narration') : null;
  const music = assets.music ? asset(assets.music, 'music') : null;
  const musicVolume = Math.min(1, Math.max(0, assets.musicVolume ?? (narration ? 0.15 : 0.5)));
  const { scenes, durationS: D } = timeline(spec);
  const look = looks(spec);
  const u = unit(W, H);
  const margin = Math.round(0.075 * u);
  const data = {
    scenes: scenes.map((t, i) => {
      const l = look[i]!;
      const s = t.scene;
      const rest: Record<string, unknown> = { ...s };
      for (const k of ['cue', 'startS', 'revealS']) delete rest[k];
      return {
        id: `s${i}`,
        start: t.start,
        duration: t.duration,
        ...rest,
        ...(s.kind === 'statement' ? { parts: heroOf(s.text, s.emphasis) } : {}),
        look: { field: l.field, ink: l.ink, shape: l.shape, shapeInk: l.shapeInk, heroColor: l.heroColor, layout: l.layout, hero: l.hero, body: l.body, small: l.small },
        rv: l.reveal,
      };
    }),
  };
  const shells = scenes
    .map((t, i) => `      <section id="s${i}" class="clip scene lay${look[i]!.layout} scene-${t.scene.kind}" data-start="${n3(t.start)}" data-duration="${n3(t.duration)}" data-track-index="1"><div class="inner" id="s${i}-in"></div></section>`)
    .join('\n');
  const brandFont = brandFontOf(spec);
  const display = brandFont ? `"${brandFont}", sans-serif` : `"${DISPLAY_FONT}", sans-serif`;
  const body = brandFont ? `"${brandFont}", sans-serif` : `"${BLACK_FONT}", sans-serif`;
  const faces = brandFont
    ? ''
    : `      @font-face { font-family: "${DISPLAY_FONT}"; src: url("${EXPLAINER_FONT_FILES[DISPLAY_FONT]}") format("truetype"); }\n      @font-face { font-family: "${BLACK_FONT}"; src: url("${EXPLAINER_FONT_FILES[BLACK_FONT]}") format("truetype"); }\n`;
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <title>Explainer</title>
    <script src="${gsap}"></script>
    <style>
${faces}      body { margin: 0; background: ${spec.palette.fields[0]}; }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; font-family: ${body}; }
      .scene { position: absolute; inset: 0; display: flex; }
      .lay0 { align-items: flex-end; justify-content: flex-start; text-align: left; }
      .lay1 { align-items: flex-start; justify-content: flex-end; text-align: right; }
      .lay2 { align-items: center; justify-content: flex-start; text-align: left; }
      .inner { box-sizing: border-box; max-width: ${Math.round(W * (H > W ? 0.94 : 0.86))}px; padding: ${margin}px; display: flex; flex-direction: column; align-items: flex-start; gap: ${Math.round(0.02 * u)}px; }
      .lay1 .inner { align-items: flex-end; }
      .slab { position: absolute; }
      .lay0 .slab { left: 0; right: 0; bottom: 0; height: ${Math.round(0.035 * u)}px; }
      .lay1 .slab { left: 0; top: 0; bottom: 0; width: ${Math.round(0.035 * u)}px; }
      .lay2 .slab { left: 0; right: 0; top: 0; height: ${Math.round(0.035 * u)}px; }
      .l { display: flex; flex-wrap: wrap; column-gap: 0.26em; margin: 0; }
      .lay1 .l { justify-content: flex-end; }
      .w { display: inline-block; opacity: 0; transform-origin: left bottom; white-space: pre; }
      .lay1 .w { transform-origin: right bottom; }
      .body { font-family: ${body}; line-height: 1.12; letter-spacing: -0.005em; }
      .hero { font-family: ${display}; ${brandFont ? 'font-weight: 800;' : ''} text-transform: uppercase; line-height: 0.92; letter-spacing: 0.005em; }
      .row { display: flex; align-items: baseline; gap: 0.5em; }
      .lay1 .row { flex-direction: row-reverse; }
      .idx { font-family: ${display}; ${brandFont ? 'font-weight: 800;' : ''} line-height: 0.9; opacity: 0; }
      .num { font-family: ${display}; ${brandFont ? 'font-weight: 800;' : ''} line-height: 0.9; opacity: 0; font-variant-numeric: tabular-nums; }
      .mark { font-family: ${display}; ${brandFont ? 'font-weight: 800;' : ''} line-height: 0.6; opacity: 0; }
      .wrongline { position: relative; }
      .strike { position: absolute; left: -1%; top: 54%; height: 0.1em; width: 102%; transform-origin: left center; transform: scaleX(0); }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="explainer" data-start="0" data-width="${W}" data-height="${H}" data-duration="${n3(D)}">
${shells}
${narration ? `      <audio id="narration" class="clip" src="${narration}" data-start="0" data-duration="${n3(D)}" data-volume="1" data-track-index="5"></audio>\n` : ''}${music ? `      <audio id="music" class="clip" src="${music}" data-start="0" data-duration="${n3(D)}" data-volume="${n3(musicVolume)}" data-track-index="6"></audio>\n` : ''}    </div>
    <script type="application/json" id="explainer-data">${safeJson(data)}</script>
    <script>
      (function () {
        var d = JSON.parse(document.getElementById('explainer-data').textContent);
        function el(tag, cls, text) {
          var e = document.createElement(tag);
          if (cls) e.className = cls;
          if (text !== undefined) e.textContent = text;
          return e;
        }
        function fmt(v, dec, pre, suf) {
          var s = Number(v).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
          return (pre || '') + s + (suf || '');
        }
        var tl = gsap.timeline({ paused: true });
        d.scenes.forEach(function (s) {
          var box = document.getElementById(s.id + '-in');
          var sec = document.getElementById(s.id);
          var L = s.look;
          var k = 0; // next entry of s.rv: one time per word shown, in reading order
          sec.style.background = L.field;
          sec.style.color = L.ink;
          var slab = el('div', 'slab');
          slab.style.background = L.shape;
          sec.insertBefore(slab, box);
          // A line of words that pop on when they are spoken. Hero words also settle from a slightly larger size.
          function words(parent, text, cls, px, hero, color) {
            var ln = el('p', 'l ' + cls);
            ln.style.fontSize = px + 'px';
            if (color) ln.style.color = color;
            text.trim().split(/\\s+/).forEach(function (wd) {
              if (!wd) return;
              var w = el('span', 'w', wd);
              ln.appendChild(w);
              var t = s.rv[k++];
              tl.set(w, { opacity: 1 }, t);
              if (hero) {
                tl.set(w, { scale: 1.16 }, t);
                tl.to(w, { scale: 1, duration: 0.18, ease: 'power4.out' }, t);
              }
            });
            parent.appendChild(ln);
            return ln;
          }
          function show(node, t) {
            tl.set(node, { opacity: 1 }, t);
          }
          if (s.kind === 'title') {
            words(box, s.title, 'hero', L.hero, true, L.heroColor);
            if (s.subtitle) words(box, s.subtitle, 'body', L.small, false, L.ink);
          } else if (s.kind === 'statement') {
            if (s.parts.pre) words(box, s.parts.pre, 'body', L.body, false, L.ink);
            words(box, s.parts.hero, 'hero', L.hero, true, L.heroColor);
            if (s.parts.post) words(box, s.parts.post, 'body', L.body, false, L.ink);
          } else if (s.kind === 'steps') {
            if (s.heading) words(box, s.heading, 'body', L.small, false, L.ink);
            s.steps.forEach(function (txt, i) {
              var row = el('div', 'row');
              row.style.fontSize = Math.round(L.body * 1.1) + 'px';
              var idx = el('span', 'idx', String(i + 1));
              idx.style.fontSize = Math.round(L.hero * 0.62) + 'px';
              idx.style.color = L.ink;
              row.appendChild(idx);
              var t0 = s.rv[k];
              words(row, txt, 'body', Math.round(L.body * 1.1), false, L.ink);
              box.appendChild(row);
              show(idx, t0);
            });
          } else if (s.kind === 'number') {
            var num = el('div', 'num', fmt(0, s.decimals, s.prefix, s.suffix));
            num.style.fontSize = L.hero + 'px';
            num.style.color = L.heroColor;
            box.appendChild(num);
            show(num, s.start + 0.1);
            var c = { v: 0 };
            tl.to(c, { v: s.value, duration: Math.min(1.4, s.duration * 0.45), ease: 'power2.out', onUpdate: function () { num.textContent = fmt(c.v, s.decimals, s.prefix, s.suffix); } }, s.start + 0.1);
            words(box, s.label, 'body', L.body, false, L.ink);
          } else if (s.kind === 'contrast') {
            var wl = words(box, s.wrong, 'body wrongline', L.body, false, L.ink);
            var strike = el('span', 'strike');
            strike.style.background = L.ink;
            wl.appendChild(strike);
            var rightAt = s.rv[k];
            words(box, s.right, 'hero', Math.round(L.hero), true, L.heroColor);
            tl.to(strike, { scaleX: 1, duration: 0.2, ease: 'power3.out' }, Math.max(s.start + 0.3, rightAt - 0.3));
          } else if (s.kind === 'quote') {
            var mark = el('span', 'mark', '\\u201c');
            mark.style.fontSize = Math.round(L.hero) + 'px';
            mark.style.color = L.ink;
            box.appendChild(mark);
            show(mark, s.start + 0.05);
            words(box, s.text, 'body', Math.round(L.body * 1.1), false, L.ink);
            if (s.source) words(box, s.source, 'body', L.small, false, L.ink);
          }
        });
        window.__timelines['explainer'] = tl;
      })();
    </script>
  </body>
</html>
`;
  return { files: { 'index.html': html }, durationS: D };
}
