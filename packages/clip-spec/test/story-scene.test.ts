/** Illustrated story scenes (design 14.17): structural checks on the agent's composition, the generated project's
 * shell, and a real hyperframes lint pass on a plausible agent-authored SVG+GSAP scene. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkStoryScene, MAX_SCENE_HTML_CHARS, MAX_STORY_SCENE_S, toStoryComposition, type StorySceneInput } from '../src/story-scene.ts';

const ROOT = resolve(import.meta.dirname, '../../..');

const scene = (over: Partial<StorySceneInput> = {}): unknown => ({
  v: 1,
  title: 'The lamp',
  width: 1080,
  height: 1920,
  bodyHtml: '<svg id="sky" viewBox="0 0 1080 1920" width="100%" height="100%"><circle id="moon" cx="200" cy="300" r="90" fill="#f1e5b6"/></svg>',
  script: "var tl = gsap.timeline({ paused: true });\ntl.to('#moon', { duration: 2, x: 40 }, 0);\nwindow.__timelines['story'] = tl;",
  ...over,
});

const assets = { narration: 'narration.m4a', narrationDurationS: 6, words: [{ word: 'The', startS: 0.1 }, { word: 'lamp', startS: 0.4 }] };

describe('checkStoryScene', () => {
  it('accepts a plausible scene', () => {
    const r = checkStoryScene(scene());
    expect(r.ok).toBe(true);
  });
  it('refuses unknown fields, an empty body or script, and an oversized body', () => {
    for (const bad of [scene({ extra: 1 } as never), scene({ bodyHtml: '' }), scene({ script: '' }), scene({ bodyHtml: 'x'.repeat(MAX_SCENE_HTML_CHARS + 1) })]) {
      expect(checkStoryScene(bad).ok, JSON.stringify(bad).slice(0, 80)).toBe(false);
    }
  });
  it('refuses an external script tag, an iframe, an embed, crossorigin, and inline event handlers', () => {
    for (const bodyHtml of [
      '<script src="https://evil.test/x.js"></script>',
      '<iframe src="https://evil.test"></iframe>',
      '<embed src="x.swf">',
      '<object data="x"></object>',
      '<video crossorigin="anonymous" src="x.mp4"></video>',
      '<div onclick="doEvil()"></div>',
    ]) {
      const r = checkStoryScene(scene({ bodyHtml }));
      expect(r.ok, bodyHtml).toBe(false);
    }
  });
  it('refuses a script tag inside bodyHtml even with no src (scripting goes in the script field)', () => {
    expect(checkStoryScene(scene({ bodyHtml: '<div></div><script>alert(1)</script>' })).ok).toBe(false);
  });
  it('refuses network, storage and dynamic-import tokens in either body or script', () => {
    for (const bad of ['fetch("https://x")', 'new WebSocket("wss://x")', 'new XMLHttpRequest()', 'localStorage.getItem("x")', 'document.cookie', 'import("./x.js")']) {
      expect(checkStoryScene(scene({ script: bad })).ok, bad).toBe(false);
      expect(checkStoryScene(scene({ bodyHtml: `<div data-x="${bad}"></div>` })).ok, bad).toBe(false);
    }
  });
  it('reports every problem at once', () => {
    const r = checkStoryScene(scene({ bodyHtml: '<iframe src="x"></iframe>', script: 'fetch("x")' }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.length).toBeGreaterThanOrEqual(2);
  });
});

describe('toStoryComposition', () => {
  it('builds a sized, timed, standalone root with the narration wired and the agent content inserted as-is', () => {
    const html = toStoryComposition(scene(), assets).files['index.html']!;
    expect(html).toContain('data-composition-id="story"');
    expect(html).toContain(`data-width="1080" data-height="1920" data-duration="6"`);
    expect(html).toContain('id="story-narration"');
    expect(html).toContain('src="narration.m4a"');
    expect(html).toContain('<circle id="moon"');
    expect(html).toContain("window.__timelines['story'] = tl;");
  });
  it('hands the agent script the narration word times as window.__storyWords', () => {
    const html = toStoryComposition(scene(), assets).files['index.html']!;
    expect(html).toContain('window.__storyWords = JSON.parse');
    const json = /<script type="application\/json" id="story-words">([^<]*)<\/script>/.exec(html)![1]!;
    expect(JSON.parse(json)).toEqual([{ word: 'The', startS: 0.1 }, { word: 'lamp', startS: 0.4 }]);
  });
  it('escapes the title; the agent content travels untouched (it is JavaScript and markup by design, not text data)', () => {
    const html = toStoryComposition(scene({ title: '</title><script>alert(1)</script>' }), assets).files['index.html']!;
    expect(html).not.toContain('</title><script>alert(1)</script>');
  });
  it('clamps duration to the allowed range', () => {
    const tooLong = toStoryComposition(scene(), { ...assets, narrationDurationS: MAX_STORY_SCENE_S + 100 });
    expect(tooLong.durationS).toBe(MAX_STORY_SCENE_S);
  });
  it('refuses an asset path that escapes the project folder', () => {
    for (const bad of ['https://evil.test/a.m4a', '../x.m4a', '/abs.m4a']) expect(() => toStoryComposition(scene(), { ...assets, narration: bad })).toThrow();
  });
  it('throws with every problem when the scene itself is invalid', () => {
    expect(() => toStoryComposition(scene({ script: '' }), assets)).toThrow(/invalid story scene/);
  });

  const hf = join(ROOT, 'node_modules/.bin/hyperframes');
  it.skipIf(!existsSync(hf))('passes hyperframes lint with no errors on a plausible agent-authored scene', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hf-story-'));
    writeFileSync(join(dir, 'index.html'), toStoryComposition(scene(), assets).files['index.html']!);
    copyFileSync(join(ROOT, 'node_modules/gsap/dist/gsap.min.js'), join(dir, 'gsap.min.js'));
    const mk = spawnSync(process.env.FFMPEG_BIN ?? 'ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=2', join(dir, 'narration.m4a')]);
    if (mk.status !== 0) writeFileSync(join(dir, 'narration.m4a'), '');
    const r = spawnSync(hf, ['lint', '--json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1' }, timeout: 60_000 });
    const out = JSON.parse(r.stdout) as { ok: boolean; errorCount: number; warningCount: number; findings: unknown[] };
    expect(out, JSON.stringify(out.findings)).toMatchObject({ ok: true, errorCount: 0 });
  });
});
