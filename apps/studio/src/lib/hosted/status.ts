/**
 * Server status for banners and Diagnostics (Req 17.3, 16.10 as revised). A health ping per server on every poll;
 * Diagnostics also lists each server's tools and reports any tool that is neither allowed for the agent nor declared
 * Studio-only, which is how a changed server shows up.
 */
import { AGENT_TOOLS, STUDIO_ONLY_TOOLS, STUDIO_ROUTE_TOOLS } from '../router/allowlist.ts';
import { serverHealthUrl, serverToken, type HostedServer, renderWorkerEnabled } from '../server-endpoints.ts';
import { hostedToolNames } from './mcp.ts';

export type ServerState = 'up' | 'failed' | 'unconfigured';

export interface ServerStatus {
  id: HostedServer;
  label: string;
  audience: 'agent' | 'studio';
  state: ServerState;
  lastError?: string;
  /** Tools the model may use from this server (agent servers only). */
  agentToolCount: number;
  /** Tools the server lists that the model does not see. */
  hiddenTools: string[];
  /** Tools the server lists that no list in allowlist.ts accounts for. */
  driftedTools: string[];
  notes: string[];
}

const SERVERS: { id: HostedServer; label: string; audience: 'agent' | 'studio' }[] = [
  { id: 'media', label: 'Media', audience: 'agent' },
  { id: 'social', label: 'Social', audience: 'agent' },
  { id: 'analytics', label: 'Analytics', audience: 'agent' },
  { id: 'social-studio', label: 'Social (Studio)', audience: 'studio' },
  { id: 'render', label: 'Render worker', audience: 'studio' },
];

async function ping(server: HostedServer): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch(serverHealthUrl(server), { signal: AbortSignal.timeout(5_000), cache: 'no-store' });
    return r.ok ? { ok: true } : { ok: false, error: `health check answered ${r.status}` };
  } catch {
    return { ok: false, error: 'not reachable' };
  }
}

export async function serverStatuses(userId: string, opts: { tools?: boolean } = {}): Promise<ServerStatus[]> {
  return Promise.all(
    SERVERS.map(async (s): Promise<ServerStatus> => {
      const agentId = s.id === 'social-studio' ? null : (s.id as keyof typeof AGENT_TOOLS);
      const base = { ...s, agentToolCount: agentId ? AGENT_TOOLS[agentId].length : 0, hiddenTools: [] as string[], driftedTools: [] as string[], notes: [] as string[] };
      if (s.id === 'render' && !renderWorkerEnabled()) return { ...base, state: 'unconfigured', lastError: 'HyperFrames rendering is off (set POLTERGEIST_RENDER_WORKER=1 once the server host runs the render worker)' };
      if (serverToken(s.id).length < 32) return { ...base, state: 'unconfigured', lastError: 'service token not configured' };
      const h = await ping(s.id);
      if (!h.ok) return { ...base, state: 'failed', lastError: h.error };
      if (!opts.tools) return { ...base, state: 'up' };
      const names = await hostedToolNames(s.id, userId);
      if (!names) return { ...base, state: 'failed', lastError: 'could not list tools' };
      const allowed = new Set<string>(agentId ? AGENT_TOOLS[agentId] : []);
      const declared = new Set<string>([...(agentId ? STUDIO_ROUTE_TOOLS[agentId] : []), ...STUDIO_ONLY_TOOLS]);
      return {
        ...base,
        state: 'up',
        hiddenTools: names.filter((n) => !allowed.has(n)),
        driftedTools: agentId ? names.filter((n) => !allowed.has(n) && !declared.has(n)) : [],
      };
    }),
  );
}
