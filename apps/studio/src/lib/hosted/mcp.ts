/**
 * Streamable HTTP client for the hosted MCP servers (design 14.1), used by Studio routes and by agent code.
 * Every call carries the service token for that server's role and the user it acts for. Results use the same
 * shape as the old stdio router: { ok: true, data } or { ok: false, error }, with errors redacted.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { classifyThrown, normalizeResult, type ToolOutcome } from '../router/normalize.ts';
import { serverToken, serverUrl, type HostedServer } from '../server-endpoints.ts';

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface CallOptions {
  signal?: AbortSignal;
  /** Default 30 s. Long work runs as jobs, so no single call should take longer. */
  timeoutMs?: number;
}

async function withClient<T>(server: HostedServer, userId: string, signal: AbortSignal | undefined, fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'poltergeist-studio', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(serverUrl(server)), {
    requestInit: { headers: { authorization: `Bearer ${serverToken(server)}`, 'x-poltergeist-workspace': userId, 'x-poltergeist-user': userId }, signal },
  });
  try {
    await client.connect(transport);
    return await fn(client);
  } finally {
    await client.close().catch(() => undefined);
  }
}

export async function hostedCall(server: HostedServer, userId: string, tool: string, args: Record<string, unknown>, opts: CallOptions = {}): Promise<ToolOutcome> {
  if (!USER_ID_RE.test(userId)) return { ok: false, error: { code: 'UNAUTHENTICATED', message: 'No signed-in user.', server } };
  if (serverToken(server).length < 32) return { ok: false, error: { code: 'SERVER_UNAVAILABLE', message: `The ${server} server is not configured.`, server } };
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 30_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    return await withClient(server, userId, signal, async (c) => normalizeResult(await c.callTool({ name: tool, arguments: args }, { signal }), server));
  } catch (e) {
    if (timeout.aborted && !opts.signal?.aborted) return { ok: false, error: { code: 'TIMEOUT', message: `${tool} did not answer in time.`, server } };
    if (signal.aborted) return { ok: false, error: { code: 'CANCELLED', message: 'The call was cancelled.', server } };
    const classified = classifyThrown(e, server, tool, signal);
    return { ok: false, error: classified.code === 'INTERNAL_ERROR' ? { code: 'SERVER_UNAVAILABLE', message: `The ${server} server could not be reached.`, server } : classified };
  }
}

/** Tool names a server lists for this user (diagnostics). */
export async function hostedToolNames(server: HostedServer, userId: string): Promise<string[] | null> {
  try {
    return await withClient(server, userId, AbortSignal.timeout(10_000), async (c) => (await c.listTools()).tools.map((t) => t.name));
  } catch {
    return null;
  }
}

/** The router-shaped caller Studio route helpers expect, bound to one workspace (its folder on the server host). */
export function callerFor(target: { workspace: { id: string } } | string) {
  const scope = typeof target === 'string' ? target : target.workspace.id;
  return {
    call: (server: string, tool: string, args: Record<string, unknown>, opts?: CallOptions) => hostedCall(server as HostedServer, scope, tool, args, opts),
  };
}
export type Caller = ReturnType<typeof callerFor>;
