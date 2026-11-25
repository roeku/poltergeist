import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mintApprovalToken } from '@poltergeist/shared';
import { tmpDir } from './helpers.ts';

const ENTRY = new URL('../src/index.ts', import.meta.url).pathname;
const APPROVAL_KEY = randomBytes(32).toString('base64');
const dataDir = tmpDir();
const outDir = join(dataDir, 'clips');
mkdirSync(outDir, { recursive: true });
const clip = join(outDir, 'c.mp4');
writeFileSync(clip, randomBytes(1024));

const env = { POLTERGEIST_DATA_DIR: dataDir, POLTERGEIST_OUTPUT_DIR: outDir, POLTERGEIST_DEMO: '1' };

async function start(role: 'agent' | 'studio', extra: Record<string, string> = {}) {
  const client = new Client({ name: 't', version: '0' });
  await client.connect(new StdioClientTransport({
    command: 'node', args: [ENTRY, `--role=${role}`],
    env: { ...(process.env as Record<string, string>), ...env, ...extra }, stderr: 'ignore',
  }));
  return client;
}

const sc = (r: unknown) => (r as { structuredContent: any }).structuredContent;

let agent: Client;
let studio: Client;
beforeAll(async () => {
  studio = await start('studio', { POLTERGEIST_APPROVAL_KEY: APPROVAL_KEY });
  agent = await start('agent');
});
afterAll(async () => {
  await agent?.close();
  await studio?.close();
});

describe('role separation', () => {
  it('agent role exposes no approval, auth, disconnect, or refresh tools', async () => {
    const names = (await agent.listTools()).tools.map((t) => t.name);
    expect(names.sort()).toEqual(['connection_status', 'create_draft', 'get_draft', 'list_drafts', 'publish_draft', 'update_draft']);
    for (const forbidden of ['approve_draft', 'auth_begin', 'auth_complete', 'disconnect', 'connection_refresh', 'setup_status', 'save_app_credentials', 'clear_app_credentials', 'set_simulation']) expect(names).not.toContain(forbidden);
  });
  it('studio role additionally exposes approve_draft', async () => {
    const names = (await studio.listTools()).tools.map((t) => t.name);
    expect(names).toContain('approve_draft');
  });
  it('agent role cannot call approve_draft even by name', async () => {
    const r = await agent.callTool({ name: 'approve_draft', arguments: { token: 'x'.repeat(30) } }).catch((e) => e);
    expect(r instanceof Error || (r as { isError?: boolean }).isError).toBeTruthy();
  });
});

describe('invalid input per tool returns INVALID_INPUT', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['create_draft', {}],
    ['create_draft', { clip_id: 'c', clip_path: clip, platform: 'instagram', caption: 'x' }],
    ['update_draft', { draft_id: 'nope' }],
    // TikTok settings are the person's choice: the agent's update_draft has no options field.
    ['update_draft', { draft_id: 'd_0123456789', options: { privacy_level: 'PUBLIC_TO_EVERYONE' } }],
    ['get_draft', { draft_id: 5 }],
    ['list_drafts', { limit: 1000 }],
    ['publish_draft', {}],
    ['connection_status', { extra: 1 }],
  ];
  for (const [tool, args] of cases) {
    it(`${tool} ${JSON.stringify(args).slice(0, 40)}`, async () => {
      const r = await agent.callTool({ name: tool, arguments: args });
      expect(r.isError).toBe(true);
      expect(sc(r).error.code).toBe('INVALID_INPUT');
      expect(sc(r).error.details.fields.length).toBeGreaterThan(0);
    });
  }
  it('approve_draft rejects bad input in the studio role', async () => {
    const r = await studio.callTool({ name: 'approve_draft', arguments: { token: 1 } });
    expect(sc(r).error.code).toBe('INVALID_INPUT');
  });
});

describe('end to end in demo mode', () => {
  it('create -> publish refused -> user approval -> publish (simulated) -> idempotent', async () => {
    const created = sc(await agent.callTool({ name: 'create_draft', arguments: { clip_id: 'c1', clip_path: clip, platform: 'x', caption: 'It lives.', hashtags: ['#spooky'] } }));
    const d = created.draft;
    expect(d.state).toBe('PENDING_APPROVAL');
    expect(d.simulated).toBe(true);
    expect(d.hashtags).toEqual(['spooky']);

    const early = await agent.callTool({ name: 'publish_draft', arguments: { draft_id: d.id } });
    expect(sc(early).error.code).toBe('NOT_APPROVED');

    const { token } = mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash });
    const approved = sc(await studio.callTool({ name: 'approve_draft', arguments: { token } }));
    expect(approved.draft.state).toBe('APPROVED');
    expect(sc(await studio.callTool({ name: 'approve_draft', arguments: { token } })).error.code).toBe('APPROVAL_INVALID');

    const post = sc(await agent.callTool({ name: 'publish_draft', arguments: { draft_id: d.id } }));
    expect(post).toMatchObject({ type: 'post', dry_run: true, already_published: false });
    expect(sc(await agent.callTool({ name: 'publish_draft', arguments: { draft_id: d.id } })).already_published).toBe(true);

    const listed = sc(await agent.callTool({ name: 'list_drafts', arguments: { state: 'PUBLISHED' } }));
    expect(listed.drafts.map((x: { id: string }) => x.id)).toContain(d.id);
  });

  it('rejects a clip outside the output directory', async () => {
    const outside = join(dataDir, 'secret.mp4');
    writeFileSync(outside, 'x');
    const r = await agent.callTool({ name: 'create_draft', arguments: { clip_id: 'c', clip_path: outside, platform: 'x', caption: 'x' } });
    expect(sc(r).error.code).toBe('INVALID_INPUT');
  });

  it('YouTube drafts get a title and respect limits', async () => {
    const ok = sc(await agent.callTool({ name: 'create_draft', arguments: { clip_id: 'c', clip_path: clip, platform: 'youtube', caption: 'Spooky short\nmore text' } }));
    expect(ok.draft.title).toBe('Spooky short');
    const bad = await agent.callTool({ name: 'create_draft', arguments: { clip_id: 'c', clip_path: clip, platform: 'x', caption: 'a'.repeat(300) } });
    expect(sc(bad).error.code).toBe('LIMIT_EXCEEDED');
  });

  it('connection_status shows simulation and no tokens', async () => {
    const r = sc(await agent.callTool({ name: 'connection_status', arguments: {} }));
    expect(r.demo).toBe(true);
    expect(r.connections.every((c: { state: string }) => c.state === 'simulation')).toBe(true);
    expect(JSON.stringify(r)).not.toMatch(/token/i);
  });
});

describe('stdout purity', () => {
  it('writes only JSON-RPC to stdout', async () => {
    const child = spawn('node', [ENTRY, '--role=agent'], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    const send = (m: object) => child.stdin.write(JSON.stringify(m) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'r', version: '0' } } });
    for (const until = Date.now() + 20_000; !out.includes('"id":1') && Date.now() < until; ) await new Promise((r) => setTimeout(r, 50));
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_draft', arguments: { draft_id: 'd_0000000000' } } });
    // Wait for the three answers rather than a fixed time: a busy machine can be slow to start the server.
    const until = Date.now() + 20_000;
    while (out.split('\n').filter(Boolean).length < 3 && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    child.kill();
    const lines = out.split('\n').filter(Boolean);
    expect(lines.length).toBeGreaterThanOrEqual(3);
    for (const l of lines) expect(JSON.parse(l).jsonrpc).toBe('2.0');
  });
});
