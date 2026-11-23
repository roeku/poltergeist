import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AGENT_TOOLS, STUDIO_ONLY_TOOLS } from '../src/lib/router/allowlist.ts';
import { expandVars, loadServerSpecs } from '../src/lib/router/spec.ts';

function root(mcp: unknown): string {
  const d = mkdtempSync(join(tmpdir(), 'pg-spec-'));
  mkdirSync(join(d, '.kiro', 'settings'), { recursive: true });
  writeFileSync(join(d, '.kiro', 'settings', 'mcp.json'), JSON.stringify(mcp));
  return d;
}

const MCP = {
  mcpServers: {
    'mcp-media': { command: 'uv', args: ['run', '--project', 'servers/mcp-media', 'mcp-media'], env: { POLTERGEIST_DATA_DIR: './data' } },
    'mcp-social': { command: 'node', args: ['servers/mcp-social/dist/index.js', '--role=agent'], env: { POLTERGEIST_DEMO: '1' }, disabledTools: ['approve_draft'] },
    'mcp-analytics': { command: 'node', args: ['servers/mcp-analytics/dist/index.js'] },
  },
};

const ENV = {
  ANTHROPIC_API_KEY: 'sk-ant-llm-key-1234567890', OPENAI_API_KEY: 'sk-openai-1234567890', GOOGLE_GENERATIVE_AI_API_KEY: 'AIzaLLMKEY1234567890123456',
  POLTERGEIST_SECRET_KEY: 'secret-key', POLTERGEIST_APPROVAL_KEY: 'approval-key', X_CLIENT_ID: 'xid', X_CLIENT_SECRET: 'xsec', GOOGLE_CLIENT_ID: 'gid',
  POLTERGEIST_DATA_DIR: './from-env', FFMPEG_BIN: '/opt/ffmpeg', HF_TOKEN: 'hf_x', PATH: '/usr/bin',
};

describe('loadServerSpecs', () => {
  const specs = loadServerSpecs(root(MCP), ENV);
  const by = (id: string) => specs.find((s) => s.id === id)!;

  it('builds the three agent servers plus a studio-role social server', () => {
    expect(specs.map((s) => s.id)).toEqual(['media', 'social', 'analytics', 'social-studio']);
    expect(specs.map((s) => s.audience)).toEqual(['agent', 'agent', 'agent', 'studio']);
  });

  it('runs the studio-role server with --role=studio and nothing else changed', () => {
    expect(by('social').args).toEqual(['servers/mcp-social/dist/index.js', '--role=agent']);
    expect(by('social-studio').args).toEqual(['servers/mcp-social/dist/index.js', '--role=studio']);
    expect(by('social-studio').command).toBe('node');
  });

  it('gives the approval signing key to the studio-role server and to nobody else', () => {
    expect(by('social-studio').env.POLTERGEIST_APPROVAL_KEY).toBe('approval-key');
    for (const id of ['media', 'social', 'analytics']) expect(by(id).env.POLTERGEIST_APPROVAL_KEY).toBeUndefined();
  });

  it('never passes LLM provider keys to any server', () => {
    for (const s of specs) {
      const blob = JSON.stringify(s.env);
      expect(blob).not.toMatch(/sk-ant|sk-openai|AIzaLLM/);
      expect(Object.keys(s.env)).not.toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY']));
    }
  });

  it('passes each server only the variables it needs', () => {
    expect(Object.keys(by('analytics').env).sort()).toEqual(['POLTERGEIST_DATA_DIR', 'POLTERGEIST_SECRET_KEY']);
    expect(by('media').env).toMatchObject({ FFMPEG_BIN: '/opt/ffmpeg', HF_TOKEN: 'hf_x' });
    expect(by('media').env.POLTERGEIST_SECRET_KEY).toBeUndefined(); // media never touches OAuth tokens
    expect(by('social').env).toMatchObject({ X_CLIENT_ID: 'xid', X_CLIENT_SECRET: 'xsec', GOOGLE_CLIENT_ID: 'gid' });
    expect(by('social').env.FFMPEG_BIN).toBeUndefined();
  });

  it('lets values written in mcp.json override the process environment', () => {
    expect(by('media').env.POLTERGEIST_DATA_DIR).toBe('./data');
    expect(by('analytics').env.POLTERGEIST_DATA_DIR).toBe('./from-env');
    expect(by('social').env.POLTERGEIST_DEMO).toBe('1');
  });

  it('runs every server from the repo root so ./data means the same folder everywhere', () => {
    const r = root(MCP);
    for (const s of loadServerSpecs(r, ENV)) expect(s.cwd).toBe(r);
  });

  it('attaches the allowlist to agent servers and none to the studio server', () => {
    expect(by('media').agentTools).toEqual(AGENT_TOOLS.media);
    expect(by('social-studio').agentTools).toEqual([]);
  });

  it('has timeouts that are generous for media and publish and tight for reads', () => {
    expect(by('media').timeouts('transcribe_video').maxTotalMs).toBeGreaterThanOrEqual(30 * 60_000);
    expect(by('social').timeouts('publish_draft').timeoutMs).toBe(120_000);
    expect(by('social').timeouts('get_draft').timeoutMs).toBe(30_000);
  });

  it('ignores unknown and disabled servers', () => {
    const r = root({ mcpServers: { ...MCP.mcpServers, 'mcp-media': { ...MCP.mcpServers['mcp-media'], disabled: true }, 'evil-server': { command: 'rm', args: ['-rf', '/'] } } });
    expect(loadServerSpecs(r, ENV).map((s) => s.id)).toEqual(['social', 'analytics', 'social-studio']);
  });

  it('has no studio server when social is not configured', () => {
    expect(loadServerSpecs(root({ mcpServers: { 'mcp-media': MCP.mcpServers['mcp-media'] } }), ENV).map((s) => s.id)).toEqual(['media']);
  });

  it('fails clearly when mcp.json is missing', () => {
    expect(() => loadServerSpecs(mkdtempSync(join(tmpdir(), 'pg-empty-')), ENV)).toThrow(/mcp.json/);
  });
});

describe('expandVars', () => {
  it('expands ${VAR}, and unset variables become empty rather than literal text', () => {
    expect(expandVars('${HOME}/Movies:${NOPE}/x', { HOME: '/h' })).toBe('/h/Movies:/x');
    expect(expandVars('plain $HOME', { HOME: '/h' })).toBe('plain $HOME');
  });
});

describe('the allowlist', () => {
  it('contains no studio-only tool', () => {
    for (const names of Object.values(AGENT_TOOLS)) for (const n of names) expect(STUDIO_ONLY_TOOLS.has(n)).toBe(false);
  });
  it('has no duplicate tool names across servers', () => {
    const all = Object.values(AGENT_TOOLS).flat();
    expect(new Set(all).size).toBe(all.length);
  });
  it('names exactly the approval, auth, platform setup, disconnect and refresh tools as studio-only', () => {
    expect([...STUDIO_ONLY_TOOLS].sort()).toEqual(['approve_draft', 'auth_begin', 'auth_complete', 'clear_app_credentials', 'connection_refresh', 'disconnect', 'save_app_credentials', 'set_simulation', 'setup_status']);
  });
});
