/**
 * Where the hosted MCP servers live (design 14.1). Production: one Funnel origin with a path per server
 * (`POLTERGEIST_SERVER_ORIGIN`). Local development: each server on its own loopback port (`npm run dev:servers`).
 * Shared by Studio routes and the eve agent; it has no other dependencies.
 */
export type HostedServer = 'media' | 'social' | 'social-studio' | 'analytics' | 'render';

const DEV_OFFSETS: Record<HostedServer, number> = { media: 0, social: 1, 'social-studio': 2, analytics: 3, render: 4 };

/** Local ports: POLTERGEIST_DEV_PORT_BASE (default 7801) plus 0 to 4, in the order media, social, social-studio, analytics, render. */
export function devPort(server: HostedServer, env: NodeJS.ProcessEnv = process.env): number {
  const base = Number(env.POLTERGEIST_DEV_PORT_BASE) || 7801;
  return base + DEV_OFFSETS[server];
}

const PATHS: Record<HostedServer, string> = { media: '/media/mcp', social: '/social/mcp', 'social-studio': '/social-studio/mcp', analytics: '/analytics/mcp', render: '/render/mcp' };

export function serverUrl(server: HostedServer, env: NodeJS.ProcessEnv = process.env): string {
  const origin = env.POLTERGEIST_SERVER_ORIGIN?.trim().replace(/\/$/, '');
  return origin ? `${origin}${PATHS[server]}` : `http://127.0.0.1:${devPort(server, env)}/mcp`;
}

/** The server's unauthenticated health route: `/healthz` next to its `/mcp` endpoint. */
export function serverHealthUrl(server: HostedServer, env: NodeJS.ProcessEnv = process.env): string {
  return serverUrl(server, env).replace(/\/mcp$/, '/healthz');
}

/**
 * Whether this Studio uses the HyperFrames render worker. Local development always does (npm run dev:servers starts it). A hosted
 * Studio does once the owner sets POLTERGEIST_RENDER_WORKER=1, after the server host runs it, so deploying first pages nobody.
 */
export function renderWorkerEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.POLTERGEIST_SERVER_ORIGIN?.trim() || env.POLTERGEIST_RENDER_WORKER === '1';
}
/** The studio-role token opens only the studio-role server; everything else takes the agent token. */
export function serverToken(server: HostedServer, env: NodeJS.ProcessEnv = process.env): string {
  return (server === 'social-studio' ? env.POLTERGEIST_STUDIO_TOKEN : env.POLTERGEIST_AGENT_TOKEN) ?? '';
}

/** Where agent code reaches the Studio's internal API. */
export function studioUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.POLTERGEIST_STUDIO_INTERNAL_URL || env.POLTERGEIST_PUBLIC_ORIGIN || env.BETTER_AUTH_URL || (env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '');
  return (raw || 'http://127.0.0.1:3000').replace(/\/$/, '');
}
