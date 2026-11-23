import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AGENT_TOOLS, type AgentServerId } from './allowlist.ts';
import type { Env } from '../env.ts';

export interface ToolTimeouts {
  /** Idle window. With resetTimeoutOnProgress it restarts on every progress notification. */
  timeoutMs: number;
  /** Hard cap for one call, progress or not. */
  maxTotalMs: number;
}

export interface ServerSpec {
  id: string;
  label: string;
  /** `agent` tools may be offered to the LLM (subject to the allowlist). `studio` servers are only ever called by Studio code. */
  audience: 'agent' | 'studio';
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  /** Allowlist for agent-audience servers. Empty for studio servers. */
  agentTools: readonly string[];
  timeouts: (tool: string) => ToolTimeouts;
}

const MIN = 60_000;

const TIMEOUTS: Record<string, (tool: string) => ToolTimeouts> = {
  media: () => ({ timeoutMs: 2 * MIN, maxTotalMs: 30 * MIN }),
  social: (tool) => (tool === 'publish_draft' ? { timeoutMs: 2 * MIN, maxTotalMs: 15 * MIN } : { timeoutMs: 30_000, maxTotalMs: 2 * MIN }),
  'social-studio': () => ({ timeoutMs: 30_000, maxTotalMs: 2 * MIN }),
  analytics: () => ({ timeoutMs: MIN, maxTotalMs: 5 * MIN }),
};

/**
 * What each server process may see from the Studio's environment. Everything else is dropped, so an LLM key or the approval signing key
 * can never leak into a server that does not need it. The approval key goes ONLY to the studio-role social server.
 */
const PASS: Record<string, readonly string[]> = {
  media: ['POLTERGEIST_DATA_DIR', 'POLTERGEIST_OUTPUT_DIR', 'POLTERGEIST_ALLOWED_ROOTS', 'POLTERGEIST_WHISPER_DEVICE', 'FFMPEG_BIN', 'FFPROBE_BIN', 'TRIBE_WORKER_PYTHON', 'HF_TOKEN'],
  social: [
    'POLTERGEIST_SECRET_KEY', 'POLTERGEIST_SECRET_KEY_PREV', 'POLTERGEIST_DATA_DIR', 'POLTERGEIST_OUTPUT_DIR', 'POLTERGEIST_DEMO', 'POLTERGEIST_DRY_RUN',
    'POLTERGEIST_X_CHAR_LIMIT', 'POLTERGEIST_OAUTH_REDIRECT_BASE', 'POLTERGEIST_OAUTH_APPS', 'POLTERGEIST_X_LIVE', 'X_CLIENT_ID', 'X_CLIENT_SECRET', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
  ],
  analytics: ['POLTERGEIST_SECRET_KEY', 'POLTERGEIST_SECRET_KEY_PREV', 'POLTERGEIST_DATA_DIR', 'POLTERGEIST_DEMO', 'POLTERGEIST_SYNTH_TIME_SCALE'],
};
PASS['social-studio'] = [...PASS.social!, 'POLTERGEIST_APPROVAL_KEY'];

const MCP_NAMES: Record<string, AgentServerId> = { 'mcp-media': 'media', 'mcp-social': 'social', 'mcp-analytics': 'analytics' };
const LABELS: Record<string, string> = { media: 'Media', social: 'Social', analytics: 'Analytics', 'social-studio': 'Social (studio role)' };

/** `${VAR}` expansion, the same syntax Kiro uses. Unset variables become empty, never the literal text. */
export function expandVars(value: string, env: Env): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name: string) => env[name] ?? '');
}

interface McpJson {
  mcpServers?: Record<string, { command?: string; args?: string[]; env?: Record<string, string>; disabled?: boolean }>;
}

export function readMcpJson(root: string): McpJson {
  const file = join(root, '.kiro', 'settings', 'mcp.json');
  if (!existsSync(file)) throw new Error(`Missing ${file}`);
  return JSON.parse(readFileSync(file, 'utf8')) as McpJson;
}

function buildEnv(id: string, fromConfig: Record<string, string> | undefined, env: Env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of PASS[id] ?? []) {
    const v = env[k];
    if (v) out[k] = v;
  }
  // Values written in mcp.json win over the process environment, as they do in Kiro.
  for (const [k, v] of Object.entries(fromConfig ?? {})) out[k] = expandVars(v, env);
  return out;
}

/**
 * Builds the server list from `.kiro/settings/mcp.json` (the agent-visible servers) plus the studio-role social server.
 * The studio-role entry is created here, in code, and never written to mcp.json, because it carries the approval key
 * and mcp.json is also loaded by Kiro's own agent.
 */
export function loadServerSpecs(root: string, env: Env = process.env): ServerSpec[] {
  const cfg = readMcpJson(root).mcpServers ?? {};
  const specs: ServerSpec[] = [];
  for (const [name, entry] of Object.entries(cfg)) {
    const id = MCP_NAMES[name];
    if (!id || entry.disabled || !entry.command) continue; // unknown servers are ignored: they have no allowlist
    specs.push({
      id,
      label: LABELS[id]!,
      audience: 'agent',
      command: entry.command,
      args: entry.args ?? [],
      env: buildEnv(id, entry.env, env),
      cwd: root,
      agentTools: AGENT_TOOLS[id],
      timeouts: TIMEOUTS[id]!,
    });
  }
  const social = specs.find((s) => s.id === 'social');
  if (social) {
    specs.push({
      id: 'social-studio',
      label: LABELS['social-studio']!,
      audience: 'studio',
      command: social.command,
      args: social.args.map((a) => (a.startsWith('--role=') ? '--role=studio' : a)),
      env: buildEnv('social-studio', cfg['mcp-social']?.env, env),
      cwd: root,
      agentTools: [],
      timeouts: TIMEOUTS['social-studio']!,
    });
  }
  return specs;
}
