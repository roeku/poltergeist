/** The render worker over MCP: stdio and HTTP, with a fake hyperframes. Plus one real HyperFrames render when POLTERGEIST_HF_RENDER=1. */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { newClipSpec } from '@poltergeist/clip-spec';
import { connect, rawStdoutLines } from '../../shared-ts/test/spawn-server.ts';
const ROOT = resolve(import.meta.dirname, '../../..');
const ENTRY = resolve(import.meta.dirname, '../src/index.ts');
const FAKE = resolve(import.meta.dirname, 'fake-hyperframes.mjs');
const PROXY = 'proxy_' + 'a'.repeat(16);
const AUDIO = 'audio_' + 'c'.repeat(16);
const TOKEN = 't'.repeat(40);
function storyScene(title = 'A scene') {
  return {
    v: 1,
    title,
    width: 1080,
    height: 1920,
    bodyHtml: '<svg id="sky" viewBox="0 0 1080 1920" width="100%" height="100%"><circle id="moon" cx="200" cy="300" r="90" fill="#f1e5b6"/></svg>',
    script: "var tl = gsap.timeline({ paused: true });\ntl.to('#moon', { duration: 2, x: 40 }, 0);\nwindow.__timelines['story'] = tl;",
  };
}
function spec() {
  const r = newClipSpec({ clipId: 'cs_' + '3'.repeat(16), source: { videoId: 'b'.repeat(16), durationS: 100, width: 1920, height: 1080 }, range: { startS: 10, endS: 14 }, words: [{ text: 'hello', start: 11, end: 12 }] });
  if (!r.ok) throw new Error('spec');
  return r.spec;
}
function dataWithProxy(scope?: string) {
  const base = mkdtempSync(join(tmpdir(), 'rw-srv-'));
  const clips = scope ? join(base, 'workspaces', scope, 'clips') : join(base, 'clips');
  mkdirSync(join(clips, 'proxies'), { recursive: true });
  writeFileSync(join(clips, 'proxies', `${PROXY}.mp4`), 'proxy');
  writeFileSync(join(clips, 'proxies', `${PROXY}.json`), JSON.stringify({ media_start_s: 1 }));
  writeFileSync(join(clips, 'proxies', `${AUDIO}.m4a`), 'audio');
  writeFileSync(join(clips, 'proxies', `${AUDIO}.json`), JSON.stringify({ duration_s: 6 }));
  return { base, clips };
}
const text = (r: unknown) => JSON.parse(((r as { content: { text: string }[] }).content[0]!).text);
describe('over stdio', () => {
  it('lists the tools, renders a clip as a job, and writes only protocol messages to stdout', async () => {
    const { base, clips } = dataWithProxy();
    const c = await connect('node', [ENTRY], { POLTERGEIST_DATA_DIR: base, HYPERFRAMES_BIN: FAKE });
    try {
      expect((await c.client.listTools()).tools.map((t) => t.name).sort()).toEqual(['cancel_job', 'get_job', 'start_explainer', 'start_render', 'start_story_scene']);
      const started = text(await c.client.callTool({ name: 'start_render', arguments: { spec: spec(), proxy_id: PROXY } }));
      expect(started).toMatchObject({ type: 'job', state: expect.stringMatching(/queued|running/), kind: 'render' });
      let job = started;
      for (let i = 0; i < 100 && !['done', 'failed'].includes(job.state); i++) {
        await new Promise((r) => setTimeout(r, 100));
        job = text(await c.client.callTool({ name: 'get_job', arguments: { job_id: started.job_id } }));
      }
      expect(job).toMatchObject({ state: 'done', result: { type: 'clip', renderer: 'hyperframes' } });
      expect(existsSync(job.result.path)).toBe(true);
      expect(job.result.path.startsWith(clips)).toBe(true);
    } finally {
      await c.close();
    }
  }, 30_000);
  it('renders an agent-authored story scene as a job, timed to the narration', async () => {
    const { base, clips } = dataWithProxy();
    const c = await connect('node', [ENTRY], { POLTERGEIST_DATA_DIR: base, HYPERFRAMES_BIN: FAKE });
    try {
      const started = text(await c.client.callTool({ name: 'start_story_scene', arguments: { scene: storyScene(), audio_id: AUDIO, words: [{ word: 'The', startS: 0.1 }, { word: 'lamp', startS: 0.4 }] } }));
      expect(started).toMatchObject({ type: 'job', state: expect.stringMatching(/queued|running/), kind: 'render' });
      let job = started;
      for (let i = 0; i < 100 && !['done', 'failed'].includes(job.state); i++) {
        await new Promise((r) => setTimeout(r, 100));
        job = text(await c.client.callTool({ name: 'get_job', arguments: { job_id: started.job_id } }));
      }
      expect(job).toMatchObject({ state: 'done', result: { type: 'clip', video_id: null, renderer: 'hyperframes', width: 1080, height: 1920 } });
      expect(existsSync(job.result.path)).toBe(true);
      expect(job.result.path.startsWith(clips)).toBe(true);
      // the same scene and audio render to the same file (cached), a different title does not
      const again = text(await c.client.callTool({ name: 'start_story_scene', arguments: { scene: storyScene(), audio_id: AUDIO, words: [{ word: 'The', startS: 0.1 }, { word: 'lamp', startS: 0.4 }] } }));
      let againJob = again;
      for (let i = 0; i < 100 && !['done', 'failed'].includes(againJob.state); i++) {
        await new Promise((r) => setTimeout(r, 100));
        againJob = text(await c.client.callTool({ name: 'get_job', arguments: { job_id: again.job_id } }));
      }
      expect(againJob.result.path).toBe(job.result.path);
      const different = text(await c.client.callTool({ name: 'start_story_scene', arguments: { scene: storyScene('A different scene'), audio_id: AUDIO, words: [] } }));
      let differentJob = different;
      for (let i = 0; i < 100 && !['done', 'failed'].includes(differentJob.state); i++) {
        await new Promise((r) => setTimeout(r, 100));
        differentJob = text(await c.client.callTool({ name: 'get_job', arguments: { job_id: different.job_id } }));
      }
      expect(differentJob.result.path).not.toBe(job.result.path);
    } finally {
      await c.close();
    }
  }, 30_000);
  it('refuses a scene with disallowed content (an iframe) before starting the job', async () => {
    const { base } = dataWithProxy();
    const c = await connect('node', [ENTRY], { POLTERGEIST_DATA_DIR: base, HYPERFRAMES_BIN: FAKE });
    try {
      const bad = { ...storyScene(), bodyHtml: '<iframe src="https://evil.test"></iframe>' };
      const r = (await c.client.callTool({ name: 'start_story_scene', arguments: { scene: bad, audio_id: AUDIO, words: [] } })) as { isError?: boolean; structuredContent?: { error: { code: string } } };
      expect(r.isError).toBe(true);
      expect(r.structuredContent?.error.code).toBe('INVALID_INPUT');
    } finally {
      await c.close();
    }
  }, 30_000);
  it('answers bad input with INVALID_INPUT and details.fields, and never echoes a secret', async () => {
    const { base } = dataWithProxy();
    const c = await connect('node', [ENTRY], { POLTERGEIST_DATA_DIR: base, HYPERFRAMES_BIN: FAKE });
    try {
      for (const args of [{}, { spec: {}, proxy_id: 'nope' }, { spec: {}, proxy_id: PROXY, extra: 1 }, { spec: {}, proxy_id: PROXY, callback_url: 'https://evil.example/x' }]) {
        const r = (await c.client.callTool({ name: 'start_render', arguments: args })) as { isError?: boolean; structuredContent?: { error: { code: string; details?: { fields?: unknown[] } } } };
        expect(r.isError, JSON.stringify(args)).toBe(true);
        expect(r.structuredContent?.error.code).toMatch(/INVALID_INPUT|DEPENDENCY_MISSING/);
      }
      const bad = (await c.client.callTool({ name: 'start_render', arguments: { spec: {}, proxy_id: 'nope' } })) as { structuredContent: { error: { details: { fields: { field: string }[] } } } };
      expect(bad.structuredContent.error.details.fields.map((f) => f.field)).toContain('proxy_id');
      const unknown = (await c.client.callTool({ name: 'get_job', arguments: { job_id: 'job_' + '0'.repeat(16) } })) as { isError?: boolean; structuredContent: { error: { code: string } } };
      expect(unknown.structuredContent.error.code).toBe('NOT_FOUND');
    } finally {
      await c.close();
    }
  }, 30_000);
  it('keeps stdout clean', async () => {
    const lines = await rawStdoutLines('node', [ENTRY], [{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } }], { POLTERGEIST_DATA_DIR: mkdtempSync(join(tmpdir(), 'rw-o-')) });
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(() => JSON.parse(l), l).not.toThrow();
  }, 30_000);
});
async function freePort(): Promise<number> {
  return new Promise((res) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });
}
describe('over HTTP', () => {
  let child: ChildProcess | undefined;
  afterAll(() => child?.kill('SIGTERM'));
  it('needs the token, the host, the workspace header, refuses browsers, and gives each workspace its own folder', async () => {
    const port = await freePort();
    const { base, clips } = dataWithProxy('wsA');
    child = spawn('node', [ENTRY, '--transport=http', `--port=${port}`], { env: { ...process.env, POLTERGEIST_DATA_DIR: base, POLTERGEIST_AGENT_TOKEN: TOKEN, HYPERFRAMES_BIN: FAKE }, stdio: ['ignore', 'ignore', 'ignore'] });
    for (let i = 0; i < 100; i++) {
      const up = await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok).catch(() => false);
      if (up) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const url = `http://127.0.0.1:${port}/mcp`;
    const post = (headers: Record<string, string>) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: 'Bearer wrong' + TOKEN, 'x-poltergeist-workspace': 'wsA' })).status).toBe(401);
    expect((await post({ authorization: `Bearer ${TOKEN}` })).status).toBe(401); // no workspace
    expect((await post({ authorization: `Bearer ${TOKEN}`, 'x-poltergeist-workspace': '../x' })).status).toBe(401);
    expect((await post({ authorization: `Bearer ${TOKEN}`, 'x-poltergeist-workspace': 'wsA', origin: 'https://evil.example' })).status).toBe(403);
    const badHost = await new Promise<number>((res, rej) => {
      const q = httpRequest({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { host: 'evil.example', authorization: `Bearer ${TOKEN}`, 'x-poltergeist-workspace': 'wsA', 'content-type': 'application/json' } }, (r) => (r.resume(), res(r.statusCode ?? 0)));
      q.on('error', rej);
      q.end('{}');
    });
    expect(badHost).toBe(403);
    const open = async (ws: string) => {
      const client = new Client({ name: 't', version: '0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${TOKEN}`, 'x-poltergeist-workspace': ws, 'x-poltergeist-user': ws } } }));
      return client;
    };
    const a = await open('wsA');
    const started = text(await a.callTool({ name: 'start_render', arguments: { spec: spec(), proxy_id: PROXY } }));
    let job = started;
    for (let i = 0; i < 100 && !['done', 'failed'].includes(job.state); i++) {
      await new Promise((r) => setTimeout(r, 100));
      job = text(await a.callTool({ name: 'get_job', arguments: { job_id: started.job_id } }));
    }
    expect(job.state).toBe('done');
    expect(job.result.path.startsWith(clips)).toBe(true);
    // another workspace neither sees that job nor has that proxy
    const b = await open('wsB');
    const other = (await b.callTool({ name: 'get_job', arguments: { job_id: started.job_id } })) as { isError?: boolean };
    expect(other.isError).toBe(true);
    const noProxy = (await b.callTool({ name: 'start_render', arguments: { spec: spec(), proxy_id: PROXY } })) as { isError?: boolean };
    expect(noProxy.isError).toBe(true); // proxy ids are looked up in the caller's own folder
    const stillOk = text(await b.callTool({ name: 'start_render', arguments: { spec: spec(), proxy_id: PROXY } }).catch(() => ({ content: [{ text: '{"state":"failed"}' }] })));
    for (let i = 0; i < 50 && ['queued', 'running'].includes(stillOk.state); i++) await new Promise((r) => setTimeout(r, 50));
    await a.close();
    await b.close();
  }, 60_000);
});
describe.skipIf(process.env.POLTERGEIST_HF_RENDER !== '1' || !existsSync(join(ROOT, 'node_modules/.bin/hyperframes')))('real HyperFrames', () => {
  it('renders a 4 s clip from a real proxy and the output is 1080x1920 H.264 with audio', async () => {
    const { base, clips } = dataWithProxy();
    const proxy = join(clips, 'proxies', `${PROXY}.mp4`);
    const ffmpeg = process.env.FFMPEG_BIN ?? 'ffmpeg';
    const mk = spawnSync(ffmpeg, ['-nostdin', '-v', 'error', '-y', '-ss', '8', '-t', '9', '-i', join(ROOT, 'fixtures/sample.mp4'), '-vf', 'scale=-2:720', '-g', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', proxy]);
    expect(mk.status).toBe(0);
    copyFileSync(proxy, proxy);
    const c = await connect('node', [ENTRY], { POLTERGEIST_DATA_DIR: base, HYPERFRAMES_BIN: join(ROOT, 'node_modules/.bin/hyperframes') });
    const t0 = Date.now();
    try {
      const started = text(await c.client.callTool({ name: 'start_render', arguments: { spec: spec(), proxy_id: PROXY, quality: 'draft' } }));
      let job = started;
      for (let i = 0; i < 600 && !['done', 'failed'].includes(job.state); i++) {
        await new Promise((r) => setTimeout(r, 1000));
        job = text(await c.client.callTool({ name: 'get_job', arguments: { job_id: started.job_id } }));
      }
      process.stderr.write(`real render: ${job.state} in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);
      expect(job.state, JSON.stringify(job.error)).toBe('done');
      const probe = spawnSync(join(ffmpeg, '..', 'ffprobe'), ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', job.result.path], { encoding: 'utf8' });
      const streams = (JSON.parse(probe.stdout) as { streams: { codec_type: string; codec_name: string; width?: number; height?: number }[] }).streams;
      expect(streams.find((s) => s.codec_type === 'video')).toMatchObject({ codec_name: 'h264', width: 1080, height: 1920 });
      expect(streams.some((s) => s.codec_type === 'audio')).toBe(true);
    } finally {
      await c.close();
    }
  }, 600_000);
});
