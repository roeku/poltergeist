/**
 * The composition generator (design 14.8, Req 25.2, 25.3): one Clip_Spec in, one HyperFrames project out. The preview
 * player and the renderer both use this output.
 *
 * Safety: nothing from the spec is ever concatenated into markup. Every caption word, title and overlay travels in one
 * JSON block (with `<`, `>`, `&`, U+2028 and U+2029 escaped, so it cannot close its <script>), and a small fixed script
 * puts it on the page with `textContent`. Asset URLs are checked against a strict pattern and HTML-escaped. The only
 * script files are GSAP (copied next to index.html) and that inline script: no network, no external fonts.
 */
import { captionGroups, checkSpec, clipSpecSchema, type ClipSpec } from './index.ts';
import { LOGO_POSITIONS, SAFE_FONTS, type LogoPosition } from './brand.ts';

export interface ComposeAssets {
  /** The footage: a relative path inside the project (render) or a same-origin path (preview). */
  video: string;
  /** Where GSAP is served from, relative to index.html. The caller copies `gsap/dist/gsap.min.js` there. */
  gsap?: string;
  brand?: ComposeBrand;
  /** Where, in the footage file, the clip's first frame is. Default: the range start (the file is the whole source). A proxy that starts earlier says so here. */
  mediaStartS?: number;
}

/** Brand kit parts the composition can show. `fontFile` is a project-relative path to an uploaded font the renderer copied in. */
export interface ComposeBrand {
  captionFont?: string;
  fontFile?: string;
  logo?: { src: string; position: LogoPosition; opacity: number; widthPct: number };
}
export interface Composition {
  files: Record<string, string>;
  durationS: number;
}

// A plain relative path, a Studio /api/ path, or the Studio's own vendored scripts under /vendor/ (GSAP, for the preview).
const ASSET_RE = /^(?:\/api\/[A-Za-z0-9/_.-]+|\/vendor\/[A-Za-z0-9_.-]+|[A-Za-z0-9_][A-Za-z0-9/_.-]*)$/;
const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** JSON that is safe inside <script type="application/json">. */
export const safeJson = (v: unknown) =>
  JSON.stringify(v)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
const FAMILY_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/;
const n = (x: number, d = 3) => Number(x.toFixed(d));

function checkAsset(p: string, what: string): string {
  if (!ASSET_RE.test(p) || p.includes('..') || p.includes('//')) throw new Error(`${what} must be a plain relative path or a Studio /api/ path`);
  return p;
}

/** The crop boxes over time, in clip seconds. Without keyframes, a centred 9:16 box. */
function cropTrack(spec: ClipSpec): { t: number; x: number; y: number; w: number; h: number }[] {
  const { width: sw, height: sh } = spec.source;
  const target = spec.output.width / spec.output.height;
  const ks = spec.reframe.keyframes.filter((k) => k.t >= spec.range.startS - 1e-6 && k.t <= spec.range.endS + 1e-6);
  if (spec.reframe.mode === 'face' && ks.length) return ks.map((k) => ({ ...k, t: n(k.t - spec.range.startS) }));
  const w = Math.min(1, (sh * target) / sw);
  const h = Math.min(1, sw / target / sh);
  return [{ t: 0, x: n((1 - w) / 2, 4), y: n((1 - h) / 2, 4), w: n(w, 4), h: n(h, 4) }];
}

export function toComposition(input: ClipSpec, assets: ComposeAssets): Composition {
  const spec = clipSpecSchema.parse(input);
  const problems = checkSpec(spec);
  if (problems.length) throw new Error(`invalid Clip_Spec: ${problems.map((p) => `${p.field} ${p.reason}`).join('; ')}`);
  const video = checkAsset(assets.video, 'video');
  const gsap = checkAsset(assets.gsap ?? 'gsap.min.js', 'gsap');
  const mediaStart = n(assets.mediaStartS ?? spec.range.startS);
  if (!Number.isFinite(mediaStart) || mediaStart < 0) throw new Error('mediaStartS must be a number of seconds');
  const D = n(spec.range.endS - spec.range.startS);
  const W = spec.output.width;
  const H = spec.output.height;
  const brand = assets.brand;
  const family = brand?.captionFont ?? 'system-ui';
  // A family is either on the safe list or one the caller declared together with its font file; nothing else reaches the CSS.
  if (brand?.captionFont && !(SAFE_FONTS as readonly string[]).includes(brand.captionFont) && !(brand.fontFile && FAMILY_RE.test(brand.captionFont))) throw new Error('captionFont must be a safe font or come with an uploaded font file');
  if (brand?.captionFont && !FAMILY_RE.test(brand.captionFont)) throw new Error('captionFont has unusual characters');
  const fontFile = brand?.fontFile ? checkAsset(brand.fontFile, 'fontFile') : null;
  const logo = brand?.logo ? { ...brand.logo, src: checkAsset(brand.logo.src, 'logo') } : null;
  if (logo && !(LOGO_POSITIONS as readonly string[]).includes(logo.position)) throw new Error('unknown logo position');
  const crops = cropTrack(spec);
  const blur = spec.reframe.mode === 'blur';
  const groups = spec.captions.enabled ? captionGroups(spec).filter((g) => g.end > 0 && g.start < D) : [];
  const style = spec.captions.style;
  const data = {
    duration: D,
    width: W,
    height: H,
    crops,
    blur,
    // The source frame, so the script can size the footage to the crop box.
    source: { width: spec.source.width, height: spec.source.height },
    groups: groups.map((g, i) => ({ id: `cap-${i}`, start: n(Math.max(0, g.start)), end: n(Math.min(D, Math.max(g.end, g.start + 0.2))), words: g.words })),
    overlays: spec.overlays.map((o, i) => ({ id: `ov-${i}`, kind: o.kind, text: o.text, start: n(o.startS), end: n(Math.min(D, o.endS)) })),
    style: { ...style, upper: style.uppercase },
  };
  // Timed elements are written as empty shells with numbers only; their text comes from the JSON block.
  const capShells = data.groups.map((g) => `      <p id="${g.id}" class="clip cap" data-start="${g.start}" data-duration="${n(g.end - g.start)}" data-track-index="2"></p>`).join('\n');
  const ovShells = data.overlays.map((o) => `      <p id="${o.id}" class="clip ov ov-${o.kind}" data-start="${o.start}" data-duration="${n(o.end - o.start)}" data-track-index="3"></p>`).join('\n');
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${W}, height=${H}" />
    <title>Clip</title>
    <script src="${escAttr(gsap)}"></script>
    <style>
      body { margin: 0; background: #000; }
${fontFile ? `      @font-face { font-family: "${family}"; src: url("${escAttr(fontFile)}"); }\n` : ''}      #root { position: relative; width: 100%; height: 100%; overflow: hidden; background: #000; font-family: "${family}", system-ui, sans-serif; }
      #logo { position: absolute; margin: 0; ${logo ? `width: ${n(logo.widthPct, 2)}%; opacity: ${n(Math.min(1, Math.max(0.1, logo.opacity)), 2)}; ${logo.position.endsWith('left') ? 'left: 48px;' : 'right: 48px;'} ${logo.position.startsWith('top') ? 'top: 140px;' : 'bottom: 420px;'}` : ''} }
      #frame { position: absolute; left: 0; top: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
      #move { position: absolute; left: 0; top: 0; }
      #footage, #backdrop { position: absolute; left: 0; top: 0; width: 100%; height: 100%; object-fit: fill; }
      #backdrop-wrap { position: absolute; inset: 0; overflow: hidden; }
      #backdrop { object-fit: cover; filter: blur(40px) brightness(0.6); transform: scale(1.15); }
      .cap { position: absolute; left: 140px; right: 140px; bottom: ${style.bottomPx}px; margin: 0; text-align: center; font-weight: 800; line-height: 1.1; font-size: ${style.fontSizePx}px; color: ${style.color};
        -webkit-text-stroke: 6px ${style.strokeColor}; paint-order: stroke fill; ${style.uppercase ? 'text-transform: uppercase;' : ''} }
      .cap-word { display: inline-block; margin: 0 0.12em; }
      .ov { position: absolute; left: 140px; right: 140px; top: 360px; margin: 0; padding: 18px 28px; border-radius: 18px; background: rgba(0, 0, 0, 0.6); color: #fff; font-size: 56px; font-weight: 700; text-align: center; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="clip" data-start="0" data-width="${W}" data-height="${H}" data-duration="${D}">
${blur ? `      <div id="backdrop-wrap"><video id="backdrop" src="${escAttr(video)}" muted playsinline data-start="0" data-duration="${D}" data-media-start="${mediaStart}" data-track-index="0"></video></div>\n` : ''}      <div id="frame"><div id="move" data-layout-allow-overflow><video id="footage" src="${escAttr(video)}" playsinline data-has-audio="true" data-volume="1" data-start="0" data-duration="${D}" data-media-start="${mediaStart}" data-track-index="1"></video></div></div>
${capShells}
${ovShells}
${logo ? `      <img id="logo" src="${escAttr(logo.src)}" alt="" data-layout-ignore />\n` : ''}    </div>
    <script type="application/json" id="clip-data">${safeJson(data)}</script>
    <script>
      (function () {
        var d = JSON.parse(document.getElementById('clip-data').textContent);
        // Text goes in with textContent only.
        d.groups.forEach(function (g) {
          var line = document.getElementById(g.id);
          g.words.forEach(function (w, i) {
            var s = document.createElement('span');
            s.className = 'cap-word';
            s.id = g.id + '-w' + i;
            s.textContent = w.text;
            if (w.color) s.style.color = w.color;
            line.appendChild(s);
          });
        });
        d.overlays.forEach(function (o) {
          document.getElementById(o.id).textContent = o.text;
        });
        var tl = gsap.timeline({ paused: true });
        // Footage sized so the crop box fills the frame; letterboxed over the blurred copy in blur mode.
        function place(c) {
          if (d.blur) {
            var s = Math.min(d.width / d.source.width, d.height / d.source.height);
            var w = d.source.width * s, h = d.source.height * s;
            return { width: w, height: h, x: (d.width - w) / 2, y: (d.height - h) / 2 };
          }
          var fw = d.width / c.w, fh = d.height / c.h;
          return { width: fw, height: fh, x: -c.x * fw, y: -c.y * fh };
        }
        var first = place(d.crops[0]);
        tl.set('#move', first, 0);
        for (var i = 1; i < d.crops.length && !d.blur; i++) {
          var prev = d.crops[i - 1], cur = d.crops[i];
          tl.to('#move', Object.assign({ duration: Math.max(0.001, cur.t - prev.t), ease: 'none' }, place(cur)), prev.t);
        }
        // Word highlight: each word turns to the highlight colour while it is spoken.
        d.groups.forEach(function (g) {
          g.words.forEach(function (w, i) {
            var sel = '#' + g.id + '-w' + i;
            var at = Math.max(0, w.start);
            tl.to(sel, { color: d.style.highlightColor, scale: w.emphasis ? 1.15 : 1.06, duration: 0.08 }, at);
            if (!w.color) tl.to(sel, { color: d.style.color, scale: 1, duration: 0.08 }, Math.max(at + 0.08, w.end));
          });
        });
        window.__timelines['clip'] = tl;
      })();
    </script>
  </body>
</html>
`;
  return { files: { 'index.html': html }, durationS: D };
}

/** The `.srt` for the spec's captions (Req 25.8), in clip time. */
export function toSrt(input: ClipSpec): string {
  const spec = clipSpecSchema.parse(input);
  if (!spec.captions.enabled) return '';
  const ts = (s: number) => {
    const ms = Math.max(0, Math.round(s * 1000));
    const p = (v: number, w = 2) => String(v).padStart(w, '0');
    return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  const D = spec.range.endS - spec.range.startS;
  return captionGroups(spec)
    .filter((g) => g.end > 0 && g.start < D)
    .map((g, i) => `${i + 1}\n${ts(Math.max(0, g.start))} --> ${ts(Math.min(D, g.end))}\n${g.words.map((w) => w.text.replace(/\r?\n/g, ' ')).join(' ')}\n`)
    .join('\n');
}
