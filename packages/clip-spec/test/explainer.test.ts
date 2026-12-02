/** Explainer_Spec (item 2d): checks, pacing, escaping, and a generated project that passes hyperframes lint. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkExplainer, displayWords, heroOf, contrastRatio, heroSize, looks, sceneSeconds, timeline, toExplainerComposition, unit, type ExplainerSpec } from '../src/explainer.ts';
const ROOT = resolve(import.meta.dirname, '../../..');
const spec = (over: Partial<ExplainerSpec> = {}): ExplainerSpec =>
  ({
    v: 1,
    title: 'Why compound interest wins',
    aspect: '16:9',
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
      spec({ scenes: Array.from({ length: 12 }, () => ({ kind: 'statement' as const, text: 'x', durationS: 29 })) }),
      spec({ scenes: [] }),
      spec({ font: 'Comic Sans' as never }),
      spec({ palette: { fields: ['red'], accent: '#000000' } as never }),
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
      cpSync(join(ROOT, 'packages/clip-spec/assets/fonts'), join(dir, 'fonts'), { recursive: true });
      const mk = spawnSync(process.env.FFMPEG_BIN ?? 'ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2', join(dir, 'narration.m4a')]);
      if (mk.status !== 0) writeFileSync(join(dir, 'narration.m4a'), '');
      const r = spawnSync(hf, ['lint', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1' }, timeout: 60_000 });
      const out = JSON.parse(r.stdout) as { ok: boolean; errorCount: number; warningCount: number; findings: unknown[] };
      expect(out, `${aspect}: ${JSON.stringify(out.findings)}`).toMatchObject({ ok: true, errorCount: 0 });
    }
  });
});
describe('the look', () => {
  const many = (n: number): ExplainerSpec =>
    ({
      v: 1,
      title: 'x',
      aspect: '16:9',
      palette: { fields: ['#ffd23f', '#f4efe6', '#ff5a36', '#1f9d6b'], accent: '#111111' },
      scenes: Array.from({ length: n }, (_, i) =>
        i % 5 === 0 ? { kind: 'title', title: 'Five ghosts' } : i % 5 === 1 ? { kind: 'statement', text: 'Start in the middle of the story', emphasis: 'middle' } : i % 5 === 2 ? { kind: 'number', value: 2, label: 'seconds to decide' } : i % 5 === 3 ? { kind: 'contrast', wrong: 'hey guys welcome back', right: 'start with the surprise' } : { kind: 'steps', steps: ['a question', 'a number', 'a bold claim'] },
      ),
    }) as ExplainerSpec;
  it('changes the flat colour field every scene and never uses the near-black default ground', () => {
    const l = looks(many(10));
    for (let i = 1; i < l.length; i++) expect(l[i]!.field).not.toBe(l[i - 1]!.field);
    const html = toExplainerComposition(many(10)).files['index.html']!;
    for (const bad of ['#0b0b12', 'gradient', 'box-shadow', 'text-shadow', 'blur(', 'drop-shadow', 'particle']) expect(html.toLowerCase()).not.toContain(bad);
    for (const x of l) expect(contrastRatio(x.field, x.ink)).toBeGreaterThanOrEqual(4.5);
  });
  it('sets key words at 15 to 30 % of the frame height and no text under 7 %', () => {
    for (const aspect of ['16:9', '9:16', '1:1'] as const) {
      const s = { ...many(10), aspect };
      const l = looks(s);
      const [W, H] = aspect === '16:9' ? [1920, 1080] : aspect === '9:16' ? [1080, 1920] : [1080, 1080];
      const u = unit(W, H);
      for (const x of l) {
        expect(x.hero / u).toBeGreaterThanOrEqual(0.15 - 1e-9);
        expect(x.hero / u).toBeLessThanOrEqual(0.3 + 1e-9);
        expect(x.small / u).toBeGreaterThanOrEqual(0.07 - 1e-3);
      }
    }
    expect(heroSize('NOW', 1536, 1080, 'title', false)).toBe(324);
    expect(heroSize('x'.repeat(80), 1536, 1080, 'title', false)).toBe(162);
  });
  it('keeps the key words readable at 1080x1920 when the 16:9 picture sits on a blurred copy (scaled by 0.5625)', () => {
    for (const x of looks(many(10))) expect(x.hero * 0.5625).toBeGreaterThanOrEqual(90);
    for (const x of looks(many(10))) expect(x.body * 0.5625).toBeGreaterThanOrEqual(40);
  });
  it('varies the layout between neighbours and does not centre everything', () => {
    const l = looks(many(12));
    for (let i = 1; i < l.length; i++) expect(l[i]!.layout).not.toBe(l[i - 1]!.layout);
    expect(new Set(l.map((x) => x.layout)).size).toBe(3);
    const html = toExplainerComposition(many(3)).files['index.html']!;
    expect(html).not.toMatch(/text-align:\s*center/);
    expect(html).not.toMatch(/justify-content:\s*center/);
  });
  it('loads the two display fonts from the project folder unless a brand font is set', () => {
    const plain = toExplainerComposition(many(2)).files['index.html']!;
    expect(plain).toContain('fonts/LeagueGothic-Regular.ttf');
    expect(plain).toContain('fonts/ArchivoBlack-Regular.ttf');
    const branded = toExplainerComposition({ ...many(2), font: 'Georgia' }).files['index.html']!;
    expect(branded).not.toContain('fonts/');
    expect(branded).toContain('"Georgia"');
    expect(toExplainerComposition({ ...many(2), font: 'Impact' }).files['index.html']!).toContain('fonts/LeagueGothic-Regular.ttf');
  });
});

describe('heroOf', () => {
  it('splits on whole words, so the three parts hold exactly the words the scene shows', () => {
    for (const [text, emphasis] of [['On a train. In bed. In a meeting.', 'bed'], ['Cut the welcome', 'Cut'], ['one two three', 'wo th'], ['nothing here', undefined]] as const) {
      const p = heroOf(text, emphasis);
      const n = [p.pre, p.hero, p.post].join(' ').trim().split(/\s+/).filter(Boolean);
      expect(n).toEqual(displayWords({ kind: 'statement', text } as never));
    }
    expect(heroOf('In bed. In a', 'bed').hero).toBe('bed.');
  });
});
