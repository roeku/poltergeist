/**
 * A small Streamable HTTP MCP client for authored agent tools (propose_hooks now, the job tools next). It sends the
 * agent token and the user the eve session runs as; the user never comes from model input.
 * Results use the same shape as the Studio router: { ok: true, data } or { ok: false, error }.
 */
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { serverToken, serverUrl, type HostedServer } from '../../src/lib/server-endpoints.ts';

export type CallResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: { code: string; message: string; details?: unknown } };

const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export async function callTool(server: Exclude<HostedServer, 'social-studio'>, userId: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallResult> {
  if (!USER_ID_RE.test(userId)) return { ok: false, error: { code: 'UNAUTHENTICATED', message: 'No signed-in user for this turn.' } };
  const client = new Client({ name: 'poltergeist-agent', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(serverUrl(server)), {
    requestInit: { headers: { authorization: `Bearer ${serverToken(server)}`, 'x-poltergeist-user': userId } },
  });
  try {
    await client.connect(transport);
    const r = await client.callTool({ name: tool, arguments: args }, { signal });
    const sc = (r as { structuredContent?: Record<string, unknown> }).structuredContent;
    if ((r as { isError?: boolean }).isError) {
      const err = (sc?.error as { code?: string; message?: string; details?: unknown } | undefined) ?? {};
      return { ok: false, error: { code: err.code ?? 'INTERNAL_ERROR', message: err.message ?? 'The tool failed.', details: err.details } };
    }
    return { ok: true, data: sc ?? {} };
  } catch (e) {
    if (signal?.aborted) return { ok: false, error: { code: 'CANCELLED', message: 'Cancelled.' } };
    return { ok: false, error: { code: 'SERVER_UNAVAILABLE', message: `The ${server} server could not be reached.`, details: { reason: e instanceof Error ? e.name : 'unknown' } } };
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** The router-shaped caller that shared Studio code (proposeHooks) expects, bound to one user. */
export function callerFor(userId: string) {
  return {
    call: (server: string, tool: string, args: Record<string, unknown>, opts?: { signal?: AbortSignal }) =>
      callTool(server as Exclude<HostedServer, 'social-studio'>, userId, tool, args, opts?.signal),
  };
}
