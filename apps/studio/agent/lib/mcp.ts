/**
 * MCP calls from authored agent tools (propose_hooks and the job steps). Same client as the Studio routes, acting as the
 * user the eve turn runs as; the user never comes from model input. Agent code never reaches the studio-role server.
 */
import type { ToolOutcome } from '../../src/lib/router/normalize.ts';
import { hostedCall } from '../../src/lib/hosted/mcp.ts';
import type { HostedServer } from '../../src/lib/server-endpoints.ts';

export type CallResult = ToolOutcome;

export function callTool(server: Exclude<HostedServer, 'social-studio'>, userId: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<CallResult> {
  return hostedCall(server, userId, tool, args, { signal });
}

/** The router-shaped caller that shared Studio code (proposeHooks) expects, bound to one user. */
export function callerFor(userId: string) {
  return {
    call: (server: string, tool: string, args: Record<string, unknown>, opts?: { signal?: AbortSignal }) => {
      if (server === 'social-studio') return Promise.resolve<CallResult>({ ok: false, error: { code: 'FORBIDDEN', message: 'Not available to the agent.' } });
      return callTool(server as Exclude<HostedServer, 'social-studio'>, userId, tool, args, opts?.signal);
    },
  };
}
