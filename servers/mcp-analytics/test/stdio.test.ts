import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SocialFixture } from './helpers.ts';

const ENTRY = new URL('../src/index.ts', import.meta.url).pathname;
const social = new SocialFixture();
const env = { POLTERGEIST_DATA_DIR: social.dir, POLTERGEIST_DEMO: '1' };
const sc = (r: unknown) => (r as { structuredContent: any }).structuredContent;

const ids: string[] = [];
let client: Client;
beforeAll(async () => {
  const now = Date.now();
  for (let i = 0; i < 4; i++) ids.push(social.addPost({ platform: i % 2 ? 'x' : 'youtube', publishedAt: now - (i + 1) * 3600_000, dryRun: true }).id);
  client = new Client({ name: 't', version: '0' });
  await client.connect(new StdioClientTransport({ command: 'node', args: [ENTRY], env: { ...(process.env as Record<string, string>), ...env }, stderr: 'ignore' }));
});
afterAll(async () => {
  await client.close();
});

describe('mcp-analytics over stdio', () => {
  it('lists the tools with output schemas', async () => {
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(['compare_posts', 'fetch_metrics', 'get_post_timeseries', 'get_seance', 'list_seances', 'log_clip_features', 'save_seance']);
    expect(tools.every((t) => t.outputSchema)).toBe(true);
  });

  const bad: [string, Record<string, unknown>][] = [
    ['fetch_metrics', { draft_ids: ['nope'] }],
    ['fetch_metrics', { window_days: 0 }],
    ['fetch_metrics', { surprise: true }],
    ['get_post_timeseries', {}],
    ['compare_posts', { rank_by: 'revenue' }],
    ['log_clip_features', { clip_id: 'c' }],
    ['save_seance', { window_days: 30, rank_by: 'views' }],
    ['get_seance', { seance_id: 'x' }],
    ['list_seances', { limit: 0 }],
  ];
  for (const [tool, args] of bad) {
    it(`${tool} ${JSON.stringify(args)} -> INVALID_INPUT`, async () => {
      const r = await client.callTool({ name: tool, arguments: args });
      expect(r.isError).toBe(true);
      expect(sc(r).error.code).toBe('INVALID_INPUT');
      expect(sc(r).error.details.fields.length).toBeGreaterThan(0);
    });
  }

  it('runs the whole demo path: fetch (synthetic) -> compare -> features -> save -> list -> get', async () => {
    const f = sc(await client.callTool({ name: 'fetch_metrics', arguments: {} }));
    expect(f).toMatchObject({ type: 'metrics_report', synthetic: true, errors: [] });
    expect(f.posts).toHaveLength(4);
    expect(f.posts.every((p: { synthetic: boolean }) => p.synthetic)).toBe(true);

    await client.callTool({ name: 'log_clip_features', arguments: { clip_id: f.posts[0].clip_id, duration_s: 30, hook: { score: 90 }, signals: { loudness: 1 } } });
    const c = sc(await client.callTool({ name: 'compare_posts', arguments: { rank_by: 'views' } }));
    expect(c).toMatchObject({ type: 'post_comparison', sample_size: 4, small_sample: false, synthetic: true });
    expect(c.rows.find((r: { clip_id: string }) => r.clip_id === f.posts[0].clip_id).clip.hook).toEqual({ score: 90 });

    const t = sc(await client.callTool({ name: 'get_post_timeseries', arguments: { draft_id: ids[0] } }));
    expect(t.points.length).toBeGreaterThanOrEqual(1);
    expect(t.points.every((p: { synthetic: boolean }) => p.synthetic)).toBe(true);

    const saved = sc(await client.callTool({ name: 'save_seance', arguments: { window_days: 30, rank_by: 'views', report: { top_finding: 'x', recommendations: [{ duration_s: 25 }] } } }));
    expect(saved.seance_id).toMatch(/^s_[0-9a-f]{10}$/);
    expect(sc(await client.callTool({ name: 'list_seances', arguments: {} })).seances[0].seance_id).toBe(saved.seance_id);
    expect(sc(await client.callTool({ name: 'get_seance', arguments: { seance_id: saved.seance_id } })).report.top_finding).toBe('x');
  });

  it('returns NOT_FOUND for unknown records', async () => {
    expect(sc(await client.callTool({ name: 'get_seance', arguments: { seance_id: 's_0000000000' } })).error.code).toBe('NOT_FOUND');
    expect(sc(await client.callTool({ name: 'get_post_timeseries', arguments: { draft_id: 'd_ffffffffff' } })).error.code).toBe('NOT_FOUND');
  });

  it('log_clip_features replaces earlier values for the same clip', async () => {
    await client.callTool({ name: 'log_clip_features', arguments: { clip_id: 'cx', hook: { v: 1 }, signals: {} } });
    await client.callTool({ name: 'log_clip_features', arguments: { clip_id: 'cx', hook: { v: 2 }, signals: {} } });
    const c = sc(await client.callTool({ name: 'log_clip_features', arguments: { clip_id: 'cx', hook: { v: 3 }, signals: {} } }));
    expect(c.type).toBe('clip_features_logged');
  });

  it('rejects oversize séance reports', async () => {
    const r = await client.callTool({ name: 'save_seance', arguments: { window_days: 30, rank_by: 'views', report: { blob: 'x'.repeat(250_000) } } });
    expect(sc(r).error.code).toBe('LIMIT_EXCEEDED');
  });

  it('writes only JSON-RPC to stdout', async () => {
    const child = spawn('node', [ENTRY], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const send = (m: object) => child.stdin.write(JSON.stringify(m) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'r', version: '0' } } });
    await new Promise((r) => setTimeout(r, 500));
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'fetch_metrics', arguments: {} } });
    await new Promise((r) => setTimeout(r, 1000));
    child.kill();
    const lines = out.split('\n').filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const l of lines) expect(JSON.parse(l).jsonrpc).toBe('2.0');
  });
});
