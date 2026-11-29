/** Explainer_Spec (item 2d): checks, pacing, escaping, and a generated project that passes hyperframes lint. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkExplainer, sceneSeconds, timeline, toExplainerComposition, type ExplainerSpec } from '../src/explainer.ts';
const ROOT = resolve(import.meta.dirname, '../../..');
const spec = (over: Partial<ExplainerSpec> = {}): ExplainerSpec =>
  ({
    v: 1,
    title: 'Why compound interest wins',
    aspect: '16:9',
    palette: { background: '#0b0b12', text: '#f4f4f8', accent: '#a3ff7a' },
    scenes: [
      { kind: 'title', title: 'Money that earns money', subtitle: 'Compound interest in one minute' },
      { kind: 'statement', text: 'Interest is paid on interest too.', emphasis: 'interest too' },
      { kind: 'steps', heading: 'Each year', steps: ['You earn on what you saved', 'Last year’s interest joins it', 'The base grows'] },
      { kind: 'number', value: 2.59, decimals: 2, prefix: '×', label: 'what 100 becomes in 20 years at 5%' },
      { kind: 'contrast', wrong: 'Saving late is fine', right: 'Time does most of the work' },
      { kind: 'quote', text: 'Start small, start early.', source: 'Every adviser' },
    ],
    ...over,
  }) as ExplainerSpec;
describe('checkExplainer', () => {
  it('accepts a valid spec and times it', () => {
    const r = checkExplainer(spec());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.durationS).toBeGreaterThan(15);
  });
  it('refuses unknown fields and kinds, empty or overlong text, control characters, emphasis not in the text, and too long a film', () => {
    const bad = [
      { ...spec(), extra: 1 },
      spec({ scenes: [{ kind: 'html', html: '<b>x</b>' } as never] }),
      spec({ scenes: [{ kind: 'statement', text: '' } as never] }),
      spec({ scenes: [{ kind: 'statement', text: 'x'.repeat(141) }] }),
      spec({ scenes: [{ kind: 'statement', text: 'bell\u0007' }] }),
      spec({ scenes: [{ kind: 'statement', text: 'hello world', emphasis: 'nope' }] }),
      spec({ scenes: Array.from({ length: 24 }, () => ({ kind: 'statement' as const, text: 'x', durationS: 15 })) }),
      spec({ scenes: [] }),
      spec({ font: 'Comic Sans' as never }),
      spec({ palette: { background: 'red', text: '#fff', accent: '#000' } as never }),
    ];
    for (const b of bad) expect(checkExplainer(b).ok, JSON.stringify(b).slice(0, 120)).toBe(false);
  });
  it('paces scenes from their words, and an explicit duration wins', () => {
    expect(sceneSeconds({ kind: 'statement', text: 'one two three' })).toBe(2.5);
    expect(sceneSeconds({ kind: 'statement', text: Array(20).fill('w').join(' ') })).toBeCloseTo(7.6, 1);
    expect(sceneSeconds({ kind: 'statement', text: 'x', durationS: 9 })).toBe(9);
    const t = timeline(spec());
    expect(t.scenes[1]!.start).toBe(t.scenes[0]!.duration);
    expect(t.durationS).toBeCloseTo(t.scenes.reduce((a, s) => a + s.duration, 0), 3);
  });
});
describe('toExplainerComposition', () => {
  const evil = '</script><script>alert(1)</script><img src=x onerror=alert(2)>&"\u2028';
  it('never puts scene text into markup: it travels in the JSON block and is set with textContent', () => {
    const html = toExplainerComposition(spec({ title: evil, scenes: [{ kind: 'statement', text: evil }, { kind: 'quote', text: evil, source: evil }] })).files['index.html']!;
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img');
    expect(html.match(/<script/g)).toHaveLength(3);
    expect(html).not.toContain('innerHTML');
    const json = /<script type="application\/json" id="explainer-data">([^<]*)<\/script>/.exec(html)![1]!;
    expect(JSON.parse(json).scenes[0].text).toBe(evil.trim()); // trimmed, otherwise untouched
  });
  it('sizes the root for the aspect and the total length, and adds narration and music only when given', () => {
    const wide = toExplainerComposition(spec());
    expect(wide.files['index.html']).toContain(`data-width="1920" data-height="1080" data-duration="${wide.durationS}"`);
    expect(toExplainerComposition(spec({ aspect: '9:16' })).files['index.html']).toContain('data-width="1080" data-height="1920"');
    expect(wide.files['index.html']).not.toContain('<audio');
    const voiced = toExplainerComposition(spec(), { narration: 'narration.m4a', music: 'music.m4a' }).files['index.html']!;
    expect(voiced).toContain('id="narration" class="clip" src="narration.m4a"');
    expect(voiced).toContain('id="music" class="clip" src="music.m4a" data-start="0"');
    expect(voiced).toMatch(/id="music"[^>]*data-volume="0.15"/);
    for (const bad of ['https://evil.test/a.m4a', '../x.m4a', '/abs.m4a']) expect(() => toExplainerComposition(spec(), { narration: bad })).toThrow();
  });
  it('uses no timers, randomness, clocks or network', () => {
    const html = toExplainerComposition(spec()).files['index.html']!;
    for (const bad of ['setTimeout', 'setInterval', 'Math.random', 'Date.now', 'fetch(', 'repeat: -1', 'requestAnimationFrame']) expect(html).not.toContain(bad);
  });
  const hf = join(ROOT, 'node_modules/.bin/hyperframes');
  it.skipIf(!existsSync(hf))('passes hyperframes lint with no errors, wide and vertical, with narration', () => {
    for (const aspect of ['16:9', '9:16'] as const) {
      const dir = mkdtempSync(join(tmpdir(), 'hf-ex-'));
      writeFileSync(join(dir, 'index.html'), toExplainerComposition(spec({ aspect }), { narration: 'narration.m4a' }).files['index.html']!);
      copyFileSync(join(ROOT, 'node_modules/gsap/dist/gsap.min.js'), join(dir, 'gsap.min.js'));
      const mk = spawnSync(process.env.FFMPEG_BIN ?? 'ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2', join(dir, 'narration.m4a')]);
      if (mk.status !== 0) writeFileSync(join(dir, 'narration.m4a'), '');
      const r = spawnSync(hf, ['lint', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1' }, timeout: 60_000 });
      const out = JSON.parse(r.stdout) as { ok: boolean; errorCount: number; warningCount: number; findings: unknown[] };
      expect(out, `${aspect}: ${JSON.stringify(out.findings)}`).toMatchObject({ ok: true, errorCount: 0 });
    }
  });
});
