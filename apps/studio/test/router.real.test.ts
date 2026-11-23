// Starts the REAL servers (media via uv, social twice, analytics) and checks what the router exposes and that the approval path works end to end.
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mintApprovalToken } from '@poltergeist/shared/approval-token';
import { AGENT_TOOLS, STUDIO_ONLY_TOOLS, STUDIO_ROUTE_TOOLS } from '../src/lib/router/allowlist.ts';
import { McpRouter } from '../src/lib/router/router.ts';
import { loadServerSpecs, type ServerSpec } from '../src/lib/router/spec.ts';

const REPO = resolve(import.meta.dirname, '../../..');
const APPROVAL_KEY = randomBytes(32).toString('base64');
const SECRET = randomBytes(32).toString('base64');

let router: McpRouter;
let dataDir: string;

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'pg-real-'));
  dataDir = join(root, 'data');
  mkdirSync(join(dataDir, 'clips'), { recursive: true });
  mkdirSync(join(root, '.kiro', 'settings'), { recursive: true });
  // Same shape as the repo's mcp.json, but run from source so no build step is needed.
  writeFileSync(join(root, '.kiro', 'settings', 'mcp.json'), JSON.stringify({
    mcpServers: {
      'mcp-media': { command: 'uv', args: ['run', '--project', join(REPO, 'servers/mcp-media'), 'mcp-media'] },
      'mcp-social': { command: process.execPath, args: [join(REPO, 'servers/mcp-social/src/index.ts'), '--role=agent'] },
      'mcp-analytics': { command: process.execPath, args: [join(REPO, 'servers/mcp-analytics/src/index.ts')] },
    },
  }));
  const specs: ServerSpec[] = loadServerSpecs(root, {
    PATH: process.env.PATH, HOME: process.env.HOME, POLTERGEIST_DATA_DIR: dataDir, POLTERGEIST_OUTPUT_DIR: join(dataDir, 'clips'), POLTERGEIST_DEMO: '1',
    POLTERGEIST_SECRET_KEY: SECRET, POLTERGEIST_APPROVAL_KEY: APPROVAL_KEY, POLTERGEIST_ALLOWED_ROOTS: join(REPO, 'fixtures'),
  });
  router = new McpRouter(specs, { log: () => undefined });
  await router.start();
}, 120_000);
afterAll(async () => router?.close());

describe('the real servers through the router', () => {
  it('all four processes come up', () => {
    expect(router.status().map((s) => [s.id, s.state])).toEqual([['media', 'up'], ['social', 'up'], ['analytics', 'up'], ['social-studio', 'up']]);
  });

  it('the model sees exactly the allowlisted tools and no studio tool', () => {
    const names = router.agentToolDefs().map((d) => d.def.name).sort();
    expect(names).toEqual(Object.values(AGENT_TOOLS).flat().sort());
    for (const n of STUDIO_ONLY_TOOLS) expect(names).not.toContain(n);
  });

  it('the allowlist matches what each agent server really exposes (nothing missing, nothing hidden)', () => {
    for (const s of router.status().filter((x) => x.audience === 'agent')) {
      const routeOnly: readonly string[] = STUDIO_ROUTE_TOOLS[s.id as keyof typeof STUDIO_ROUTE_TOOLS];
      expect([...s.hiddenTools].sort(), `${s.id} exposes tools that are neither allowed nor declared Studio-only`).toEqual([...routeOnly].sort());
      expect(s.agentToolCount).toBe(AGENT_TOOLS[s.id as keyof typeof AGENT_TOOLS].length);
    }
  });

  it('the studio-role server has the approval tool, and it is reachable only by Studio code', async () => {
    const studio = router.status().find((s) => s.id === 'social-studio')!;
    expect(studio.hiddenTools).toContain('approve_draft');
    expect(studio.agentToolCount).toBe(0);
  });

  it('serves a clip request end to end through the router (media health, then ingest)', async () => {
    const h = await router.call('media', 'media_health', {});
    expect(h).toMatchObject({ ok: true, data: { type: 'media_health' } });
    const v = await router.call('media', 'inspect_video', { path: join(REPO, 'fixtures', 'sample.mp4') });
    expect(v).toMatchObject({ ok: true, data: { type: 'video_info', width: 960, height: 540 } });
  });

  it('runs the whole approval path: draft by the agent, refused until a user approval token, then published in demo mode', async () => {
    const clip = join(dataDir, 'clips', 'c.mp4');
    writeFileSync(clip, randomBytes(2048));
    const created = await router.call('social', 'create_draft', { clip_id: 'c1', clip_path: clip, platform: 'x', caption: 'It lives.', hashtags: ['spooky'] });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error(`create_draft failed: ${JSON.stringify(created.error)}`);
    const d = created.data.draft as { id: string; rev: number; content_hash: string; state: string };
    expect(d.state).toBe('PENDING_APPROVAL');

    expect(await router.call('social', 'publish_draft', { draft_id: d.id })).toMatchObject({ ok: false, error: { code: 'NOT_APPROVED' } });
    // The agent-role process has no approval tool at all:
    expect(await router.call('social', 'approve_draft', { token: 'x'.repeat(40) })).toMatchObject({ ok: false });

    const { token } = mintApprovalToken(APPROVAL_KEY, { draft: d.id, rev: d.rev, h: d.content_hash });
    expect(await router.call('social-studio', 'approve_draft', { token })).toMatchObject({ ok: true, data: { draft: { state: 'APPROVED' } } });
    expect(await router.call('social-studio', 'approve_draft', { token })).toMatchObject({ ok: false, error: { code: 'APPROVAL_INVALID' } }); // single use
    expect(await router.call('social', 'publish_draft', { draft_id: d.id })).toMatchObject({ ok: true, data: { type: 'post', dry_run: true } });
  });

  it('serves analytics for the simulated post', async () => {
    const r = await router.call('analytics', 'fetch_metrics', {});
    expect(r).toMatchObject({ ok: true, data: { type: 'metrics_report', synthetic: true } });
  });
});
