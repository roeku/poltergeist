/** Brand kit: schema, the media server parameters, what the model may read, and the composition generator's use of it. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandKitSchema, DEFAULT_BRAND_KIT, describeKit, kitCaptionStyle, newClipSpec, toMediaBrand } from '../src/index.ts';
import { toComposition } from '../src/compose.ts';
const ROOT = resolve(import.meta.dirname, '../../..');
const fid = 'bf_' + 'a'.repeat(16);
const spec = () => {
  const r = newClipSpec({ clipId: 'cs_' + '1'.repeat(16), source: { videoId: 'a'.repeat(16), durationS: 100, width: 1920, height: 1080 }, range: { startS: 10, endS: 20 }, words: [{ text: 'hello', start: 11, end: 12 }] });
  if (!r.ok) throw new Error('spec');
  return r.spec;
};
describe('brand kit schema', () => {
  it('has defaults, rejects extra fields, unsafe fonts and bad colours', () => {
    expect(DEFAULT_BRAND_KIT.caption.fontSizePx).toBe(72);
    expect(brandKitSchema.safeParse({ extra: 1 }).success).toBe(false);
    expect(brandKitSchema.safeParse({ fonts: { caption: { kind: 'builtin', family: 'Comic Sans, "x"' } } }).success).toBe(false);
    expect(brandKitSchema.safeParse({ fonts: { caption: { kind: 'upload', fileId: '../../etc/passwd' } } }).success).toBe(false);
    expect(brandKitSchema.safeParse({ caption: { textColor: 'red' } }).success).toBe(false);
    expect(brandKitSchema.safeParse({ logo: { fileId: fid, opacity: 0 } }).success).toBe(false);
    expect(brandKitSchema.safeParse({ intro: { assetId: 'nope' } }).success).toBe(false);
    expect(brandKitSchema.safeParse({ fonts: { caption: { kind: 'builtin', family: 'Georgia' } }, logo: { fileId: fid } }).success).toBe(true);
  });
});
describe('toMediaBrand', () => {
  const kit = brandKitSchema.parse({ fonts: { caption: { kind: 'upload', fileId: fid } }, caption: { outline: 'box', highlightSpokenWord: false }, logo: { fileId: fid, position: 'bottom-left' }, intro: { assetId: 'ast_' + '1'.repeat(20) } });
  it('maps a kit to the render parameters and drops references that no longer resolve', () => {
    const m = toMediaBrand(kit, { files: { [fid]: 'https://x.test/brand/ws/a.ttf' }, videos: { ['ast_' + '1'.repeat(20)]: 'b'.repeat(16) } });
    expect(m).toMatchObject({ caption: { font_ref: 'https://x.test/brand/ws/a.ttf', outline: 'box', highlight_word: false }, logo: { position: 'bottom-left' }, intro_video_id: 'b'.repeat(16) });
    const gone = toMediaBrand(kit, { files: {}, videos: {} });
    expect(gone.logo).toBeUndefined();
    expect(gone.intro_video_id).toBeUndefined();
    expect(gone.caption.font_ref).toBeUndefined();
  });
  it('shows the model names and settings but never a file location', () => {
    const d = JSON.stringify(describeKit(kit, { files: { [fid]: 'brand.ttf' }, assets: { ['ast_' + '1'.repeat(20)]: 'Intro 2s' } }));
    expect(d).toContain('brand.ttf');
    expect(d).toContain('Intro 2s');
    expect(d).not.toContain('https://');
  });
  it('turns the kit into a caption style for the spec, with one colour when the highlight is off', () => {
    expect(kitCaptionStyle(kit)).toMatchObject({ highlightColor: kit.caption.textColor });
  });
});
describe('composition with a brand', () => {
  it('sets the font and logo from fixed values only', () => {
    const html = toComposition(spec(), { video: 'footage.mp4', brand: { captionFont: 'Georgia', logo: { src: 'brand/logo.png', position: 'bottom-left', opacity: 0.5, widthPct: 20 } } }).files['index.html']!;
    expect(html).toContain('font-family: "Georgia"');
    expect(html).toContain('<img id="logo" src="brand/logo.png"');
    expect(html).toMatch(/#logo \{[^}]*left: 48px;[^}]*bottom: 420px/);
  });
  it('refuses a font that is not safe, a family with odd characters and a logo path that leaves the project', () => {
    const v = { video: 'f.mp4' };
    expect(() => toComposition(spec(), { ...v, brand: { captionFont: 'Evil Font' } })).toThrow();
    expect(() => toComposition(spec(), { ...v, brand: { captionFont: 'a";}</style><script>x', fontFile: 'brand/f.ttf' } })).toThrow();
    expect(() => toComposition(spec(), { ...v, brand: { logo: { src: 'https://evil.test/l.png', position: 'top-left', opacity: 1, widthPct: 10 } } })).toThrow();
    expect(() => toComposition(spec(), { ...v, brand: { logo: { src: 'l.png', position: 'middle' as never, opacity: 1, widthPct: 10 } } })).toThrow();
    expect(toComposition(spec(), { ...v, brand: { captionFont: 'Acme Sans', fontFile: 'brand/acme.ttf' } }).files['index.html']).toContain('@font-face { font-family: "Acme Sans"');
  });
  const hf = join(ROOT, 'node_modules/.bin/hyperframes');
  it.skipIf(!existsSync(hf))('passes hyperframes lint with the logo and an uploaded font', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hf-'));
    const html = toComposition(spec(), { video: 'footage.mp4', brand: { captionFont: 'Acme Sans', fontFile: 'acme.ttf', logo: { src: 'logo.png', position: 'top-right', opacity: 0.8, widthPct: 16 } } }).files['index.html']!;
    writeFileSync(join(dir, 'index.html'), html);
    copyFileSync(join(ROOT, 'node_modules/gsap/dist/gsap.min.js'), join(dir, 'gsap.min.js'));
    copyFileSync(join(ROOT, 'fixtures/sample.mp4'), join(dir, 'footage.mp4'));
    writeFileSync(join(dir, 'logo.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    writeFileSync(join(dir, 'acme.ttf'), Buffer.alloc(16));
    const r = spawnSync(hf, ['lint', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1' }, timeout: 60_000 });
    const out = JSON.parse(r.stdout) as { ok: boolean; errorCount: number; findings: unknown[] };
    expect(out, JSON.stringify(out.findings)).toMatchObject({ ok: true, errorCount: 0 });
  });
});
