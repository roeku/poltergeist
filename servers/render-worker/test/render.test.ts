/** The render worker (task 33.3): jobs, the HyperFrames run, cancellation, and what it refuses. A fake hyperframes stands in for the CLI. */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, afterEach } from 'vitest';
import { newClipSpec, applyOps, type ClipSpec } from '@poltergeist/clip-spec';
import { JobManager, signBody } from '../src/jobs.ts';
import { alignExplainer } from '@poltergeist/clip-spec/narration';
import { childEnv, renderExplainer, renderSpec, validateExplainer, type RenderConfig } from '../src/render.ts';
const FAKE = resolve(import.meta.dirname, 'fake-hyperframes.mjs');
const GSAP = resolve(import.meta.dirname, '../../../node_modules/gsap/dist/gsap.min.js');
const FONTS = resolve(import.meta.dirname, '../../../packages/clip-spec/assets/fonts');
const PROXY = 'proxy_' + 'a'.repeat(16);
function setup(mediaStart = 1) {
  const root = mkdtempSync(join(tmpdir(), 'rw-'));
  const clips = join(root, 'clips');
  mkdirSync(join(clips, 'proxies'), { recursive: true });
  writeFileSync(join(clips, 'proxies', `${PROXY}.mp4`), 'proxy bytes');
  writeFileSync(join(clips, 'proxies', `${PROXY}.json`), JSON.stringify({ media_start_s: mediaStart }));
  const cfg: RenderConfig = { clipsDir: clips, workDir: join(root, 'work'), hyperframesBin: FAKE, gsapFile: GSAP, fontsDir: FONTS, timeoutMs: 20_000, workers: '2', precheck: 'lint', env: { PATH: process.env.PATH, HOME: root, POLTERGEIST_AGENT_TOKEN: 'x'.repeat(40), BLOB_READ_WRITE_TOKEN: 'secret-blob' } };
  return { root, clips, cfg };
}
function spec(title = 'A title'): ClipSpec {
  const r = newClipSpec({ clipId: 'cs_' + '2'.repeat(16), source: { videoId: 'b'.repeat(16), durationS: 100, width: 1920, height: 1080 }, range: { startS: 10, endS: 20 }, words: [{ text: title.startsWith('MODE:') ? title : 'hello', start: 11, end: 12 }, { text: 'world', start: 12.2, end: 13 }] });
  if (!r.ok) throw new Error('spec');
  const t = applyOps(r.spec, [{ op: 'set_title', title: title.startsWith('MODE:') ? 'A title' : title }]);
  if (!t.ok) throw new Error('title');
  return t.spec;
}
const noop = { progress: () => undefined };
const never = new AbortController().signal;
describe('renderSpec', () => {
  it('writes the project, runs hyperframes with a clean environment and safe flags, and writes the clip, srt and description', async () => {
    const { cfg, clips } = setup();
    const seen: number[] = [];
    const r = await renderSpec(cfg, { jobId: 'w_1', spec: spec(), proxyId: PROXY, quality: 'standard' }, { progress: (f) => seen.push(f) }, never);
    expect(r).toMatchObject({ type: 'clip', width: 1080, height: 1920, start_s: 10, end_s: 20, duration_s: 10, renderer: 'hyperframes', cached: false });
    expect(existsSync(r.path as string) && (r.path as string).startsWith(clips)).toBe(true);
    expect(readFileSync(r.srt_path as string, 'utf8')).toContain('hello world');
    expect(JSON.parse(readFileSync(String(r.path).replace(/\.mp4$/, '.json'), 'utf8')).clip_id).toBe(r.clip_id);
    expect(seen.at(-1)).toBe(1);
    expect(seen.some((f) => f > 0.1 && f < 0.9)).toBe(true); // progress parsed from the CLI's output
    expect(readdirSync(cfg.workDir)).toEqual([]); // the job folder is gone
    expect(readdirSync(clips).filter((f) => f.includes('.tmp'))).toEqual([]);
  });
  it('gives hyperframes no tokens, telemetry off, a restricted page, argument lists and the right footage offset', async () => {
    const { cfg, root } = setup(1.5);
    await renderSpec(cfg, { jobId: 'w_9', spec: spec(), proxyId: PROXY, quality: 'draft' }, noop, never);
    const seen = JSON.parse(readFileSync(join(root, 'poltergeist-fake-hf-seen.json'), 'utf8')) as { cmd: string; args: string[]; env: string[]; footage: boolean; gsap: boolean; telemetry: string; restrict: string; index: string };
    expect(seen.cmd).toBe('render'); // the last call
    expect(seen.args).toEqual(expect.arrayContaining(['--no-browser-gpu', '--output', 'out.mp4', '--quality', 'draft', '--workers', '2']));
    expect(seen).toMatchObject({ footage: true, gsap: true, telemetry: '1', restrict: '1', index: '1.5' }); // the clip starts 1.5 s into the proxy
    expect(seen.env).not.toEqual(expect.arrayContaining(['POLTERGEIST_AGENT_TOKEN']));
    expect(seen.env).not.toEqual(expect.arrayContaining(['BLOB_READ_WRITE_TOKEN']));
    const env = childEnv({ PATH: '/bin', HOME: '/h', POLTERGEIST_AGENT_TOKEN: 'a', BLOB_READ_WRITE_TOKEN: 'b', POLTERGEIST_SECRET_KEY: 'c', DATABASE_URL: 'd' });
    expect(Object.keys(env).sort()).toEqual(['CI', 'DO_NOT_TRACK', 'HOME', 'HYPERFRAMES_NO_TELEMETRY', 'PATH', 'PRODUCER_RESTRICT_PAGE_NETWORK']);
  });
  it('fails with the findings when the precheck finds problems, and with the output when the render crashes', async () => {
    const { cfg } = setup();
    await expect(renderSpec(cfg, { jobId: 'w_2', spec: spec('MODE:lintfail'), proxyId: PROXY, quality: 'draft' }, noop, never)).rejects.toMatchObject({ code: 'RENDER_FAILED', details: { stage: 'lint', findings: [{ code: 'x' }] } });
    await expect(renderSpec(cfg, { jobId: 'w_3', spec: spec('MODE:fail'), proxyId: PROXY, quality: 'draft' }, noop, never)).rejects.toMatchObject({ code: 'RENDER_FAILED', details: { stage: 'render', exit_code: 3, output_tail: expect.arrayContaining(['boom: chrome crashed']) } });
    expect(readdirSync(cfg.workDir)).toEqual([]);
    expect(readdirSync(cfg.clipsDir).filter((f) => f.startsWith('clip_'))).toEqual([]);
  });
  it('stops a render that runs too long and one that ignores SIGTERM', async () => {
    const { cfg } = setup();
    const t0 = Date.now();
    await expect(renderSpec({ ...cfg, timeoutMs: 1500 }, { jobId: 'w_4', spec: spec('MODE:stubborn'), proxyId: PROXY, quality: 'draft' }, noop, never)).rejects.toMatchObject({ code: 'RENDER_FAILED', details: { timed_out: true } });
    expect(Date.now() - t0).toBeLessThan(15_000);
  }, 30_000);
  it('refuses an invalid spec, a bad or missing proxy id, and a proxy outside the folder', async () => {
    const { cfg, root } = setup();
    const go = (over: object) => renderSpec(cfg, { jobId: 'w_5', spec: spec(), proxyId: PROXY, quality: 'draft', ...over }, noop, never);
    await expect(go({ spec: { v: 1 } })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(go({ spec: { ...spec(), range: { startS: 10, endS: 500 } } })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(go({ proxyId: '../../etc/passwd' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(go({ proxyId: 'proxy_' + 'b'.repeat(16) })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // a symlink in the proxies folder that points out of it
    writeFileSync(join(root, 'secret.mp4'), 'x');
    const { symlinkSync } = await import('node:fs');
    symlinkSync(join(root, 'secret.mp4'), join(cfg.clipsDir, 'proxies', 'proxy_' + 'c'.repeat(16) + '.mp4'));
    writeFileSync(join(cfg.clipsDir, 'proxies', 'proxy_' + 'c'.repeat(16) + '.json'), '{"media_start_s":0}');
    await expect(go({ proxyId: 'proxy_' + 'c'.repeat(16) })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });
  it('is cached by spec: the same spec and quality does not render again', async () => {
    const { cfg } = setup();
    const a = await renderSpec(cfg, { jobId: 'w_6', spec: spec(), proxyId: PROXY, quality: 'standard' }, noop, never);
    const b = await renderSpec(cfg, { jobId: 'w_7', spec: spec(), proxyId: PROXY, quality: 'standard' }, noop, never);
    const c = await renderSpec(cfg, { jobId: 'w_8', spec: spec(), proxyId: PROXY, quality: 'draft' }, noop, never);
    expect(b).toMatchObject({ cached: true, clip_id: a.clip_id });
    expect(c.clip_id).not.toBe(a.clip_id);
  });
});
describe('JobManager', () => {
  const calls: { url: string; body: string; headers: Record<string, string> }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body), headers: init.headers as Record<string, string> });
    return new Response('ok', { status: 200 });
  }) as unknown as typeof fetch;
  afterEach(() => (calls.length = 0));
  const mk = (extra = {}) => new JobManager({ hostCap: 2, callbackKey: 'k'.repeat(40), callbackHosts: ['poltergeist.example'], fetch: fakeFetch, progressEveryMs: 0, ...extra });
  it('returns a job at once, saves its state, reports progress and the result, and signs every callback', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jm-'));
    const m = mk();
    const j = m.start({ scope: 'ws1', folder: dir, kind: 'render', callbackUrl: 'https://poltergeist.example/api/jobs/callback', run: async (r) => (r.progress(0.5, 'half'), { type: 'clip', ok: 1 }) });
    expect(j).toMatchObject({ type: 'job', state: 'queued', kind: 'render' });
    for (let i = 0; i < 100 && m.get('ws1', dir, j.job_id).state !== 'done'; i++) await new Promise((r) => setTimeout(r, 20));
    expect(m.get('ws1', dir, j.job_id)).toMatchObject({ state: 'done', pct: 1, result: { ok: 1 } });
    expect(JSON.parse(readFileSync(join(dir, `${j.job_id}.json`), 'utf8')).state).toBe('done');
    await new Promise((r) => setTimeout(r, 50));
    const events = calls.map((c) => (JSON.parse(c.body) as { event: string; seq: number }));
    expect(events.map((e) => e.event)).toEqual(expect.arrayContaining(['running', 'progress', 'done']));
    expect(events.map((e) => e.seq)).toEqual([...events.map((e) => e.seq)].sort((a, b) => a - b));
    for (const c of calls) expect(c.headers['x-poltergeist-signature']).toBe(signBody('k'.repeat(40), j.job_id, c.body));
  });
  it('keeps workspaces apart, runs one job per workspace at a time, and cancels', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'jm-'));
    const m = mk();
    const order: string[] = [];
    const slow = (name: string) => async (_r: unknown, signal: AbortSignal) => {
      order.push(`start ${name}`);
      await new Promise<void>((res, rej) => {
        const t = setTimeout(res, 150);
        signal.addEventListener('abort', () => (clearTimeout(t), rej(new Error('aborted'))));
      });
      order.push(`end ${name}`);
      return {};
    };
    const a1 = m.start({ scope: 'wsA', folder: dir, kind: 'render', run: slow('a1') });
    const a2 = m.start({ scope: 'wsA', folder: dir, kind: 'render', run: slow('a2') });
    expect(() => m.get('wsB', dir, a1.job_id)).not.toThrow(); // the file is in a shared folder in this test; the live record is not
    expect(m.get('wsA', dir, a2.job_id).stage).toMatch(/Waiting for 1 earlier/);
    m.cancel('wsA', dir, a2.job_id);
    for (let i = 0; i < 100 && m.get('wsA', dir, a2.job_id).state === 'queued'; i++) await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 100 && m.get('wsA', dir, a1.job_id).state !== 'done'; i++) await new Promise((r) => setTimeout(r, 20));
    expect(m.get('wsA', dir, a2.job_id).state).toBe('cancelled');
    expect(order).toEqual(['start a1', 'end a1']); // a2 never started
  });
  it('refuses callbacks to other hosts, plain http, or when no key is set; an unknown job id is NOT_FOUND', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jm-'));
    const m = mk();
    for (const url of ['https://evil.example/cb', 'http://poltergeist.example/cb', 'https://user:pw@poltergeist.example/cb', 'ftp://x', 'not a url']) {
      expect(() => m.start({ scope: 's', folder: dir, kind: 'render', callbackUrl: url, run: async () => ({}) }), url).toThrow();
    }
    expect(() => mk({ callbackKey: undefined }).start({ scope: 's', folder: dir, kind: 'render', callbackUrl: 'https://poltergeist.example/cb', run: async () => ({}) })).toThrow(/not configured/);
    expect(() => m.get('s', dir, 'job_' + '0'.repeat(16))).toThrow(/Unknown job/);
    expect(() => m.get('s', dir, '../x')).toThrow(/Invalid job id/);
  });
  it('reports a job that was running when the server stopped as interrupted', () => {
    const dir = mkdtempSync(join(tmpdir(), 'jm-'));
    const id = 'job_' + '1'.repeat(16);
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ type: 'job', job_id: id, kind: 'render', state: 'running', pct: 0.4, stage: null, created_at: 1, updated_at: 1, result: null, error: null }));
    expect(mk().get('s', dir, id)).toMatchObject({ state: 'failed', error: { code: 'JOB_INTERRUPTED' } });
  });
  it('posts a callback only to the configured host', async () => {
    const hits: string[] = [];
    const srv = createServer((req, res) => (hits.push(req.url ?? ''), res.writeHead(200).end()));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as AddressInfo).port;
    const m = new JobManager({ hostCap: 1, callbackKey: 'k'.repeat(40), callbackHosts: [], progressEveryMs: 0 });
    const dir = mkdtempSync(join(tmpdir(), 'jm-'));
    const j = m.start({ scope: 's', folder: dir, kind: 'render', callbackUrl: `http://127.0.0.1:${port}/api/jobs/callback`, run: async () => ({}) });
    for (let i = 0; i < 100 && !hits.length; i++) await new Promise((r) => setTimeout(r, 20));
    expect(hits[0]).toBe('/api/jobs/callback');
    srv.close();
    void j;
  });
});

describe('renderExplainer', () => {
  const AUDIO = 'audio_' + 'c'.repeat(16);
  const words = 'Every creator has ghosts. Not the fun kind. Ghost number one the slow intro'.split(' ').map((w, i) => ({ w, start: 0.3 + i * 0.5, end: 0.7 + i * 0.5 }));
  const aligned = (title = 'Five ghosts') => {
    const r = alignExplainer({ v: 1, title, scenes: [{ kind: 'title', title: 'Ghosts' }, { kind: 'statement', text: 'Not the fun kind', cue: 'Not the fun kind' }, { kind: 'title', title: 'One', cue: 'Ghost number one' }] }, words, 8);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return r.spec;
  };
  function withAudio(durationS = 8) {
    const s = setup();
    writeFileSync(join(s.clips, 'proxies', `${AUDIO}.m4a`), 'aac bytes');
    writeFileSync(join(s.clips, 'proxies', `${AUDIO}.json`), JSON.stringify({ duration_s: durationS }));
    return s;
  }
  it('renders the scenes with the narration and the fonts in the project, and writes the video and its description', async () => {
    const { cfg, clips } = withAudio();
    const r = await renderExplainer(cfg, { jobId: 'x_1', spec: aligned(), audioId: AUDIO, quality: 'standard' }, noop, never);
    expect(r).toMatchObject({ type: 'explainer', width: 1920, height: 1080, duration_s: 8, scenes: 3, narrated: true, renderer: 'hyperframes', cached: false });
    expect(existsSync(r.path as string) && (r.path as string).startsWith(clips)).toBe(true);
    expect(String(r.path)).toMatch(/explainer_[0-9a-f]{16}\.mp4$/);
    expect(readdirSync(cfg.workDir)).toEqual([]);
    const again = await renderExplainer(cfg, { jobId: 'x_2', spec: aligned(), audioId: AUDIO, quality: 'standard' }, noop, never);
    expect(again).toMatchObject({ cached: true, explainer_id: r.explainer_id });
  });
  it('refuses a bad spec, a missing or mismatched narration, and an audio id that is a path', () => {
    const { clips } = withAudio(8);
    expect(() => validateExplainer(clips, { v: 1 })).toThrow(/does not pass/);
    expect(() => validateExplainer(clips, aligned())).toThrow(/needs the narration/);
    expect(() => validateExplainer(clips, aligned(), 'audio_' + 'd'.repeat(16))).toThrow(/does not exist/);
    expect(() => validateExplainer(clips, aligned(), '../../etc/passwd')).toThrow(/Invalid audio id/);
    const long = withAudio(30);
    expect(() => validateExplainer(long.clips, aligned(), AUDIO)).toThrow(/differ in length/);
    expect(validateExplainer(clips, aligned(), AUDIO).durationS).toBe(8);
  });
  it('does not leave a partial file when HyperFrames fails', async () => {
    const { cfg, clips } = withAudio();
    await expect(renderExplainer(cfg, { jobId: 'x_3', spec: { ...aligned(), scenes: aligned().scenes.map((x, i) => (i === 0 ? { ...x, title: 'MODE:fail' } : x)) }, audioId: AUDIO, quality: 'draft' }, noop, never)).rejects.toMatchObject({ code: 'RENDER_FAILED', details: { stage: 'render' } });
    expect(readdirSync(clips).filter((f) => f.startsWith('explainer_'))).toEqual([]);
  });
});
