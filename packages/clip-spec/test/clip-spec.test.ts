/** Clip_Spec: schema, ops, the checks applyOps enforces (with seeded property runs), and the generator's escaping. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyOps, captionGroups, checkSpec, clipSpecSchema, newClipSpec, SAFE_BOTTOM_PX, type ClipSpec, type EditOp } from '../src/index.ts';
import { safeJson, toComposition, toSrt } from '../src/compose.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const source = { videoId: 'a'.repeat(16), durationS: 120, width: 1920, height: 1080 };
const words = Array.from({ length: 40 }, (_, i) => ({ text: `word${i}`, start: 10 + i * 0.5, end: 10 + i * 0.5 + 0.4 }));
function base(): ClipSpec {
  const r = newClipSpec({ clipId: 'cs_' + '1'.repeat(16), source, range: { startS: 10, endS: 30 }, words });
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.spec;
}
/** Small deterministic PRNG, so the property runs are the same every time. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

describe('newClipSpec', () => {
  it('cuts words to the range and starts at revision 1 with captions on', () => {
    const s = base();
    expect(s.rev).toBe(1);
    expect(s.captions.enabled).toBe(true);
    expect(s.captions.words.every((w) => w.start >= 10 && w.end <= 30)).toBe(true);
    expect(s.captions.words.map((w) => w.id).slice(0, 3)).toEqual(['w0', 'w1', 'w2']);
    expect(s.reframe.mode).toBe('center');
    expect(checkSpec(s)).toEqual([]);
  });
  it('refuses a range past the end or outside 1 to 180 s', () => {
    const mk = (startS: number, endS: number, durationS = 400) => newClipSpec({ clipId: 'cs_' + '1'.repeat(16), source: { ...source, durationS }, range: { startS, endS } }).ok;
    expect(mk(110, 125, 120)).toBe(false);
    expect(mk(10, 10.5)).toBe(false);
    expect(mk(0, 181)).toBe(false);
    expect(mk(0, 180)).toBe(true);
  });
});

describe('applyOps', () => {
  it('applies ops in order, bumps the revision once, and leaves the input alone', () => {
    const s = base();
    const r = applyOps(s, [{ op: 'set_range', startS: 12, endS: 28 }, { op: 'set_group_size', groupSize: 2 }, { op: 'set_caption_style', style: { fontSizePx: 90 } }, { op: 'set_title', title: 'Hi' }]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec).toMatchObject({ rev: 2, range: { startS: 12, endS: 28 }, title: 'Hi', captions: { groupSize: 2, style: { fontSizePx: 90, color: '#ffffff' } } });
    expect(s.rev).toBe(1);
    expect(applyOps(r.spec, [{ op: 'set_title', title: null }]).ok && 'title' in (applyOps(r.spec, [{ op: 'set_title', title: null }]) as { spec: object }).spec).toBe(false);
  });
  it('refuses unknown ops, extra fields, captions below the safe zone, a range past the end, and bad overlays', () => {
    const s = base();
    const bad: unknown[] = [
      [{ op: 'write_html', html: '<script>' }],
      [{ op: 'set_range', startS: 1, endS: 2, extra: true }],
      [{ op: 'set_caption_style', style: { bottomPx: SAFE_BOTTOM_PX - 1 } }],
      [{ op: 'set_range', startS: 100, endS: 130 }],
      [{ op: 'set_overlay', index: 3, overlay: { kind: 'title', text: 'x', startS: 0, endS: 1 } }],
      [{ op: 'set_overlay', index: 0, overlay: { kind: 'title', text: 'x', startS: 0, endS: 40 } }],
      [{ op: 'remove_overlay', index: 0 }],
      [{ op: 'set_word_override', wordId: 'w999', override: { text: 'x' } }],
      [{ op: 'set_reframe_keyframes', keyframes: [{ t: 2, x: 0, y: 0, w: 0.5, h: 1 }, { t: 1, x: 0, y: 0, w: 0.5, h: 1 }] }],
      [{ op: 'set_reframe_keyframes', keyframes: [{ t: 2, x: 0.8, y: 0, w: 0.5, h: 1 }] }],
      [{ op: 'set_caption_style', style: { color: 'red; background:url(x)' } }],
      [],
      'not a list',
    ];
    for (const ops of bad) expect(applyOps(s, ops), JSON.stringify(ops)).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
  });
  it('drops overrides of words that are replaced', () => {
    const s = applyOps(base(), [{ op: 'set_word_override', wordId: 'w1', override: { emphasis: true } }]);
    if (!s.ok) throw new Error('setup');
    const r = applyOps(s.spec, [{ op: 'set_caption_words', words: [{ id: 'w0', text: 'only', start: 11, end: 12 }] }]);
    expect(r.ok && r.spec.captions.overrides).toEqual({});
  });
  it('property: any sequence of random ops either fails without change or yields a spec that passes every check', () => {
    const rand = rng(42);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
    for (let run = 0; run < 400; run++) {
      let s = base();
      for (let step = 0; step < 6; step++) {
        const a = rand() * 130 - 5;
        const ops: EditOp[] = [
          { op: 'set_range', startS: a, endS: a + rand() * 200 - 10 },
          { op: 'set_group_size', groupSize: pick([1, 2, 3] as const) },
          { op: 'set_caption_style', style: { bottomPx: Math.round(rand() * 1400 + 400), fontSizePx: Math.round(rand() * 150 + 10) } },
          { op: 'set_overlay', index: Math.floor(rand() * 3), overlay: { kind: 'hook_text', text: 'Hook', startS: rand() * 30, endS: rand() * 40 } },
          { op: 'set_reframe_mode', mode: pick(['face', 'center', 'blur'] as const) },
          { op: 'set_captions_enabled', enabled: rand() > 0.5 },
        ];
        const before = JSON.stringify(s);
        const r = applyOps(s, [pick(ops)]);
        if (r.ok) {
          expect(clipSpecSchema.safeParse(r.spec).success).toBe(true);
          expect(checkSpec(r.spec)).toEqual([]);
          expect(r.spec.rev).toBe(s.rev + 1);
          const len = r.spec.range.endS - r.spec.range.startS;
          expect(len >= 1 && len <= 180 && r.spec.range.endS <= source.durationS).toBe(true);
          expect(r.spec.captions.style.bottomPx).toBeGreaterThanOrEqual(SAFE_BOTTOM_PX);
          s = r.spec;
        } else {
          expect(JSON.stringify(s)).toBe(before);
        }
      }
    }
  });
});

describe('captions', () => {
  it('groups up to the group size, breaks on a pause, and uses clip time', () => {
    const s = base();
    const g = captionGroups(s);
    expect(g[0]!.words.map((w) => w.text)).toEqual(['word0', 'word1', 'word2']);
    expect(g[0]!.start).toBe(0);
    const paused = applyOps(s, [{ op: 'set_caption_words', words: [{ id: 'w0', text: 'a', start: 10, end: 10.3 }, { id: 'w1', text: 'b', start: 11.5, end: 11.8 }] }]);
    expect(paused.ok && captionGroups(paused.spec).length).toBe(2);
  });
  it('writes an .srt in clip time', () => {
    const srt = toSrt(base());
    expect(srt.startsWith('1\n00:00:00,000 --> 00:00:01,400\nword0 word1 word2\n')).toBe(true);
  });
});

describe('toComposition', () => {
  const evil = '</script><script>alert(1)</script>&"\u2028';
  const evil2 = '<img src=x onerror=alert(2)>';
  const spec = (): ClipSpec => {
    const r = applyOps(base(), [
      { op: 'set_caption_words', words: [{ id: 'w0', text: evil, start: 11, end: 12 }, { id: 'w1', text: evil2, start: 12.1, end: 12.5 }] },
      { op: 'set_overlay', index: 0, overlay: { kind: 'title', text: evil + evil2, startS: 0, endS: 3 } },
    ]);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.spec;
  };
  it('never puts spec text into markup: one script block of escaped JSON, read with textContent', () => {
    const html = toComposition(spec(), { video: 'footage.mp4' }).files['index.html']!;
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('onerror=alert(2)>');
    expect(html.match(/<script/g)).toHaveLength(3); // gsap, the JSON block, the fixed script
    expect(html).toContain('.textContent = ');
    expect(html).not.toContain('innerHTML');
    const json = /<script type="application\/json" id="clip-data">([^<]*)<\/script>/.exec(html)![1]!;
    expect(JSON.parse(json).groups[0].words[0].text).toBe(evil);
    expect(safeJson('</script>')).toBe('"\\u003c/script\\u003e"');
  });
  it('refuses asset paths that could leave the project or reach the network', () => {
    for (const video of ['https://evil.test/a.mp4', '//evil.test/a.mp4', '../secret.mp4', 'a"onload="x', 'javascript:alert(1)']) {
      expect(() => toComposition(spec(), { video }), video).toThrow();
    }
    expect(() => toComposition(spec(), { video: '/api/media/aaaaaaaaaaaaaaaa/proxy.mp4' })).not.toThrow();
  });
  it('sets the root to 1080x1920 for the clip length, trims the footage, and keeps captions in the safe zone', () => {
    const html = toComposition(spec(), { video: 'footage.mp4' }).files['index.html']!;
    expect(html).toContain('data-width="1080" data-height="1920" data-duration="20"');
    expect(html).toContain('data-media-start="10"');
    expect(html).toMatch(/\.cap \{[^}]*bottom: 760px/);
    expect(html).not.toContain('crossorigin');
  });
  it('refuses a spec that does not pass the checks', () => {
    const s = base();
    expect(() => toComposition({ ...s, range: { startS: 0, endS: 500 } }, { video: 'footage.mp4' })).toThrow(/invalid Clip_Spec/);
  });
  const hf = join(ROOT, 'node_modules/.bin/hyperframes');
  it.skipIf(!existsSync(hf))('passes hyperframes lint with no findings', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hf-'));
    writeFileSync(join(dir, 'index.html'), toComposition(spec(), { video: 'footage.mp4' }).files['index.html']!);
    copyFileSync(join(ROOT, 'node_modules/gsap/dist/gsap.min.js'), join(dir, 'gsap.min.js'));
    copyFileSync(join(ROOT, 'fixtures/sample.mp4'), join(dir, 'footage.mp4'));
    const r = spawnSync(hf, ['lint', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1' }, timeout: 60_000 });
    const out = JSON.parse(r.stdout) as { ok: boolean; errorCount: number; warningCount: number; findings: unknown[] };
    expect(out, JSON.stringify(out.findings)).toMatchObject({ ok: true, errorCount: 0, warningCount: 0 });
  });
  // The full check opens headless Chrome; run it with POLTERGEIST_HF_CHECK=1 (it was run when this was written: ok, 0 errors).
  it.skipIf(!existsSync(hf) || process.env.POLTERGEIST_HF_CHECK !== '1')('passes hyperframes check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hf-'));
    writeFileSync(join(dir, 'index.html'), toComposition(base(), { video: 'footage.mp4' }).files['index.html']!);
    copyFileSync(join(ROOT, 'node_modules/gsap/dist/gsap.min.js'), join(dir, 'gsap.min.js'));
    copyFileSync(join(ROOT, 'fixtures/sample.mp4'), join(dir, 'footage.mp4'));
    const r = spawnSync(hf, ['check', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1' }, timeout: 120_000 });
    expect((JSON.parse(r.stdout) as { ok: boolean }).ok).toBe(true);
  }, 150_000);
});
