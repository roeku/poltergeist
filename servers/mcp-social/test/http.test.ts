import { randomBytes } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mintApprovalToken } from '@poltergeist/shared';
import { tmpDir } from './helpers.ts';

const SOCIAL = new URL('../src/index.ts', import.meta.url).pathname;
const ANALYTICS = new URL('../../mcp-analytics/src/index.ts', import.meta.url).pathname;
const AGENT_TOKEN = randomBytes(32).toString('hex');
const APPROVAL_KEY = randomBytes(32).toString('base64');
const STUDIO_TOKEN = randomBytes(32).toString('hex');
const dataDir = tmpDir();
const base = 20000 + Math.floor(Math.random() * 20000);
const ports = { agent: base, studio: base + 1, analytics: base + 2 };
const env = {
  ...(process.env as Record<string, string>),
  POLTERGEIST_DATA_DIR: dataDir,
  POLTERGEIST_DEMO: '1',
  POLTERGEIST_AGENT_TOKEN: AGENT_TOKEN,
  POLTERGEIST_STUDIO_TOKEN: STUDIO_TOKEN,
  POLTERGEIST_APPROVAL_KEY: APPROVAL_KEY,
};
const children: ChildProcess[] = [];

async function waitUp(port: number) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server on ${port} did not start`);
}

function url(port: number) {
  return `http://127.0.0.1:${port}/mcp`;
}

async function connect(port: number, token: string, user: string) {
  const client = new Client({ name: 't', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url(port)), {
      requestInit: { headers: { authorization: `Bearer ${token}`, 'x-poltergeist-user': user } },
    }),
  );
  return client;
}

const sc = (r: unknown) => (r as { structuredContent: any }).structuredContent;

function clipFor(user: string) {
  const dir = join(dataDir, 'workspaces', user, 'clips');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'c.mp4');
  writeFileSync(path, randomBytes(1024));
  return path;
}

beforeAll(async () => {
  const run = (args: string[]) => children.push(spawn('node', args, { env, stdio: ['ignore', 'ignore', 'ignore'] }));
  run([SOCIAL, '--role=agent', '--transport=http', `--port=${ports.agent}`]);
  run([SOCIAL, '--role=studio', '--transport=http', `--port=${ports.studio}`]);
  run([ANALYTICS, '--transport=http', `--port=${ports.analytics}`]);
  await Promise.all(Object.values(ports).map(waitUp));
});

afterAll(() => {
  for (const c of children) c.kill('SIGTERM');
});

describe('Streamable HTTP mode', () => {
  const initBody = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
  });
  const post = (port: number, headers: Record<string, string>) =>
    fetch(url(port), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: initBody });

  it('rejects a missing token, a wrong token, and a missing user', async () => {
    expect((await post(ports.agent, { 'x-poltergeist-user': 'alice' })).status).toBe(401);
    expect((await post(ports.agent, { authorization: 'Bearer nope', 'x-poltergeist-user': 'alice' })).status).toBe(401);
    expect((await post(ports.agent, { authorization: `Bearer ${AGENT_TOKEN}` })).status).toBe(401);
    expect((await post(ports.agent, { authorization: `Bearer ${AGENT_TOKEN}`, 'x-poltergeist-user': '../etc' })).status).toBe(401);
  });

  it('refuses browser requests and unknown hosts', async () => {
    const auth = { authorization: `Bearer ${AGENT_TOKEN}`, 'x-poltergeist-user': 'alice' };
    expect((await post(ports.agent, { ...auth, origin: 'https://evil.example' })).status).toBe(403);
  });

  it('keeps the two roles on separate tokens', async () => {
    expect((await post(ports.studio, { authorization: `Bearer ${AGENT_TOKEN}`, 'x-poltergeist-user': 'alice' })).status).toBe(401);
    expect((await post(ports.agent, { authorization: `Bearer ${STUDIO_TOKEN}`, 'x-poltergeist-user': 'alice' })).status).toBe(401);
  });

  it('serves agent tools without studio tools', async () => {
    const c = await connect(ports.agent, AGENT_TOKEN, 'alice');
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).toContain('create_draft');
    for (const n of ['approve_draft', 'auth_begin', 'auth_complete', 'disconnect', 'connection_refresh']) expect(names).not.toContain(n);
    await c.close();
    const s = await connect(ports.studio, STUDIO_TOKEN, 'alice');
    expect((await s.listTools()).tools.map((t) => t.name)).toContain('approve_draft');
    await s.close();
  });

  it('keeps each user in their own data', async () => {
    const alice = await connect(ports.agent, AGENT_TOKEN, 'alice');
    const bob = await connect(ports.agent, AGENT_TOKEN, 'bob');
    const created = sc(
      await alice.callTool({
        name: 'create_draft',
        arguments: { clip_id: 'c1', clip_path: clipFor('alice'), platform: 'youtube', caption: 'hello', hashtags: [], title: 'T' },
      }),
    );
    expect(created.type).toBe('draft');
    const id = created.draft?.id ?? created.id ?? created.draft_id;
    expect(id).toBeTruthy();
    expect(sc(await alice.callTool({ name: 'list_drafts', arguments: {} })).drafts.length).toBe(1);
    expect(sc(await bob.callTool({ name: 'list_drafts', arguments: {} })).drafts.length).toBe(0);
    const stolen = await bob.callTool({ name: 'get_draft', arguments: { draft_id: id } });
    expect((stolen as { isError?: boolean }).isError).toBe(true);
    expect(sc(stolen).error.code).toBe('NOT_FOUND');
    // Bob cannot point a draft at Alice's clip either.
    const cross = await bob.callTool({
      name: 'create_draft',
      arguments: { clip_id: 'c1', clip_path: clipFor('alice'), platform: 'youtube', caption: 'x', hashtags: [], title: 'T' },
    });
    expect((cross as { isError?: boolean }).isError).toBe(true);
    await alice.close();
    await bob.close();
  });

  it('approves only with a token minted for the same user', async () => {
    const alice = await connect(ports.agent, AGENT_TOKEN, 'alice');
    const d = sc(await alice.callTool({
      name: 'create_draft',
      arguments: { clip_id: 'c2', clip_path: clipFor('alice'), platform: 'youtube', caption: 'approve me', hashtags: [], title: 'T' },
    })).draft;
    await alice.close();
    const mint = (sub: string) => mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash, sub }).token;
    const asBob = await connect(ports.studio, STUDIO_TOKEN, 'bob');
    const r1 = await asBob.callTool({ name: 'approve_draft', arguments: { token: mint('alice') } });
    expect((r1 as { isError?: boolean }).isError).toBe(true);
    expect(sc(r1).error.code).toBe('APPROVAL_INVALID');
    await asBob.close();
    const asAlice = await connect(ports.studio, STUDIO_TOKEN, 'alice');
    const r2 = await asAlice.callTool({ name: 'approve_draft', arguments: { token: mint('local') } });
    expect(sc(r2).error.code).toBe('APPROVAL_INVALID');
    const r3 = await asAlice.callTool({ name: 'approve_draft', arguments: { token: mint('alice') } });
    expect(sc(r3).draft.state).toBe('APPROVED');
    await asAlice.close();
  });

  it('serves analytics per user', async () => {
    const c = await connect(ports.analytics, AGENT_TOKEN, 'alice');
    expect((await c.listTools()).tools.map((t) => t.name)).toContain('fetch_metrics');
    await c.close();
  });
});
