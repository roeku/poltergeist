/**
 * Explainer_Spec (item 2d): a text-led explainer video from a script or topic, as structured scenes. The agent writes the scenes
 * (never markup); `toExplainerComposition` turns them into a HyperFrames project that the render worker renders.
 *
 * Scene kinds follow the explainer guidance in the HyperFrames skills: one idea per scene, large lines rather than bullet slides,
 * steps revealed one at a time when they are named, a number that lands, a wrong idea struck through and the right one printed
 * over it. Every word travels in one escaped JSON block and goes on the page with `textContent`, like the clip generator.
 */
import * as z from 'zod/v4';
import { safeJson } from './compose.ts';
import { SAFE_FONTS } from './brand.ts';
export const EXPLAINER_SIZES = { '16:9': { width: 1920, height: 1080 }, '9:16': { width: 1080, height: 1920 }, '1:1': { width: 1080, height: 1080 } } as const;
export const MAX_SCENES = 24;
export const MAX_EXPLAINER_S = 300;
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour like #ffcc00');
const noControl = (s: string) => ![...s].some((c) => c.charCodeAt(0) < 32 && c !== '\n');
const line = (max: number) => z.string().trim().min(1).max(max).refine(noControl, 'no control characters');
const dur = z.number().min(1.5).max(30).optional().describe('Seconds. Leave out to time it from the number of words');
export const sceneSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('title'), title: line(80), subtitle: line(120).optional(), durationS: dur }).strict(),
  z.object({ kind: z.literal('statement'), text: line(140), emphasis: line(40).optional().describe('A word or phrase from text to colour'), durationS: dur }).strict(),
  z.object({ kind: z.literal('steps'), heading: line(80).optional(), steps: z.array(line(80)).min(2).max(6), durationS: dur }).strict(),
  z.object({ kind: z.literal('number'), value: z.number().finite().min(-1e12).max(1e12), decimals: z.number().int().min(0).max(3).default(0), prefix: line(6).optional(), suffix: line(12).optional(), label: line(100), durationS: dur }).strict(),
  z.object({ kind: z.literal('contrast'), wrong: line(100), right: line(100), durationS: dur }).strict(),
  z.object({ kind: z.literal('quote'), text: line(200), source: line(80).optional(), durationS: dur }).strict(),
]);
export type Scene = z.infer<typeof sceneSchema>;
export const explainerSchema = z
  .object({
    v: z.literal(1),
    title: line(120),
    aspect: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
    scenes: z.array(sceneSchema).min(1).max(MAX_SCENES),
    palette: z.object({ background: hex.default('#0b0b12'), text: hex.default('#f4f4f8'), accent: hex.default('#a3ff7a') }).strict().default({ background: '#0b0b12', text: '#f4f4f8', accent: '#a3ff7a' }),
    font: z.enum(SAFE_FONTS).optional(),
  })
  .strict();
export type ExplainerSpec = z.infer<typeof explainerSchema>;
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
/** Text-led pacing from the explainer guidance: 0.5 s plus 0.3 s a word, with room for each step to appear, never under 2.5 s. */
export function sceneSeconds(s: Scene): number {
  if (s.durationS) return s.durationS;
  const n =
    s.kind === 'title' ? words(s.title) + words(s.subtitle ?? '') : s.kind === 'statement' ? words(s.text) : s.kind === 'steps' ? words(s.heading ?? '') + s.steps.reduce((a, x) => a + words(x), 0) + s.steps.length * 2 : s.kind === 'number' ? words(s.label) + 4 : s.kind === 'contrast' ? words(s.wrong) + words(s.right) + 3 : words(s.text) + words(s.source ?? '');
  return Math.round(Math.max(2.5, Math.min(30, 0.8 + 0.3 * n + 0.8)) * 10) / 10;
}
export interface Timed {
  scene: Scene;
  start: number;
  duration: number;
}
export function timeline(spec: ExplainerSpec): { scenes: Timed[]; durationS: number } {
  let t = 0;
  const scenes = spec.scenes.map((scene) => {
    const d = sceneSeconds(scene);
    const out = { scene, start: Math.round(t * 1000) / 1000, duration: d };
    t += d;
    return out;
  });
  return { scenes, durationS: Math.round(t * 1000) / 1000 };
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
  for (const [i, s] of p.data.scenes.entries()) {
    if (s.kind === 'statement' && s.emphasis && !s.text.toLowerCase().includes(s.emphasis.toLowerCase())) problems.push({ field: `scenes.${i}.emphasis`, reason: 'must be a word or phrase that appears in text' });
  }
  const { durationS } = timeline(p.data);
  if (durationS > MAX_EXPLAINER_S) problems.push({ field: 'scenes', reason: `the video would be ${Math.round(durationS)} s; the limit is ${MAX_EXPLAINER_S} s` });
  return problems.length ? { ok: false, problems } : { ok: true, spec: p.data, durationS };
}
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
const n3 = (x: number) => Math.round(x * 1000) / 1000;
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
  const portrait = H > W;
  const big = portrait ? 92 : 104;
  const data = {
    scenes: scenes.map((t, i) => ({ id: `s${i}`, start: t.start, duration: t.duration, ...t.scene })),
    palette: spec.palette,
  };
  const shells = scenes
    .map((t, i) => `      <section id="s${i}" class="clip scene scene-${t.scene.kind}" data-start="${n3(t.start)}" data-duration="${n3(t.duration)}" data-track-index="1"><div class="inner" id="s${i}-in"></div></section>`)
    .join('\n');
  const family = spec.font ? `"${spec.font}", ` : '';
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <title>Explainer</title>
    <script src="${gsap}"></script>
    <style>
      body { margin: 0; background: ${spec.palette.background}; }
      #root { position: relative; width: 100%; height: 100%; overflow: hidden; background: ${spec.palette.background}; color: ${spec.palette.text}; font-family: ${family}system-ui, sans-serif; }
      .ground { position: absolute; inset: 0; background: radial-gradient(circle at 30% 20%, ${spec.palette.accent}22, transparent 60%), ${spec.palette.background}; }
      .scene { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
      .inner { width: ${portrait ? 80 : 72}%; text-align: ${portrait ? 'center' : 'left'}; }
      .big { margin: 0; font-size: ${big}px; font-weight: 800; line-height: 1.05; letter-spacing: -0.01em; }
      .mid { margin: 0.6em 0 0; font-size: ${Math.round(big * 0.42)}px; font-weight: 500; opacity: 0.82; line-height: 1.25; }
      .accent { color: ${spec.palette.accent}; }
      .step { display: flex; gap: 0.6em; align-items: baseline; margin: 0.35em 0; font-size: ${Math.round(big * 0.5)}px; font-weight: 650; }
      .step b { color: ${spec.palette.accent}; font-variant-numeric: tabular-nums; }
      .num { font-size: ${Math.round(big * 2)}px; font-weight: 900; line-height: 1; color: ${spec.palette.accent}; font-variant-numeric: tabular-nums; }
      .wrong { position: relative; display: inline-block; opacity: 0.6; }
      .strike { position: absolute; left: -2%; top: 52%; height: 0.09em; width: 104%; background: ${spec.palette.accent}; transform-origin: left center; }
      .rule { width: 3.2em; height: 0.14em; margin: 0.5em 0; background: ${spec.palette.accent}; transform-origin: left center; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="explainer" data-start="0" data-width="${W}" data-height="${H}" data-duration="${n3(D)}">
      <div id="ground" class="clip ground" data-start="0" data-duration="${n3(D)}" data-track-index="0"></div>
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
          var t0 = s.start;
          var parts = [];
          if (s.kind === 'title') {
            parts.push(box.appendChild(el('h1', 'big', s.title)));
            box.appendChild(el('div', 'rule'));
            if (s.subtitle) parts.push(box.appendChild(el('p', 'mid', s.subtitle)));
          } else if (s.kind === 'statement') {
            var p = el('p', 'big');
            var at = s.emphasis ? s.text.toLowerCase().indexOf(s.emphasis.toLowerCase()) : -1;
            if (at >= 0) {
              p.appendChild(document.createTextNode(s.text.slice(0, at)));
              p.appendChild(el('span', 'accent', s.text.slice(at, at + s.emphasis.length)));
              p.appendChild(document.createTextNode(s.text.slice(at + s.emphasis.length)));
            } else p.textContent = s.text;
            parts.push(box.appendChild(p));
          } else if (s.kind === 'steps') {
            if (s.heading) parts.push(box.appendChild(el('p', 'mid', s.heading)));
            s.steps.forEach(function (txt, i) {
              var row = el('div', 'step');
              row.appendChild(el('b', '', String(i + 1)));
              row.appendChild(el('span', '', txt));
              parts.push(box.appendChild(row));
            });
          } else if (s.kind === 'number') {
            var num = box.appendChild(el('div', 'num', fmt(0, s.decimals, s.prefix, s.suffix)));
            parts.push(num);
            parts.push(box.appendChild(el('p', 'mid', s.label)));
            var c = { v: 0 };
            tl.to(c, { v: s.value, duration: Math.min(1.6, s.duration * 0.45), ease: 'power2.out', onUpdate: function () { num.textContent = fmt(c.v, s.decimals, s.prefix, s.suffix); } }, t0 + 0.3);
          } else if (s.kind === 'contrast') {
            var w = el('p', 'big wrong', s.wrong);
            var strike = el('span', 'strike');
            w.appendChild(strike);
            parts.push(box.appendChild(w));
            var r = box.appendChild(el('p', 'big accent', s.right));
            parts.push(r);
            tl.fromTo(strike, { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: 'power2.inOut' }, t0 + Math.min(1.4, s.duration * 0.3));
          } else if (s.kind === 'quote') {
            parts.push(box.appendChild(el('p', 'big', '\u201c' + s.text + '\u201d')));
            if (s.source) parts.push(box.appendChild(el('p', 'mid', s.source)));
          }
          // Each part appears in turn across the first half of the scene, then holds; the scene eases out at its end.
          var step = Math.min(0.9, (s.duration * 0.5) / Math.max(1, parts.length));
          parts.forEach(function (p, i) {
            var at = t0 + 0.15 + i * step;
            if (s.kind === 'contrast' && i === 1) at = t0 + Math.min(1.4, s.duration * 0.3) + 0.5;
            tl.fromTo(p, { opacity: 0, y: 28 }, { opacity: 1, y: 0, duration: 0.5, ease: 'power3.out' }, at);
          });
          tl.to(box, { opacity: 0, duration: 0.3, ease: 'power1.in' }, t0 + s.duration - 0.35);
        });
        window.__timelines['explainer'] = tl;
      })();
    </script>
  </body>
</html>
`;
  return { files: { 'index.html': html }, durationS: D };
}
