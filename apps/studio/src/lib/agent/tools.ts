import { dynamicTool, jsonSchema, type ToolSet } from 'ai';
import type { McpRouter, ProgressInfo } from '../router/router.ts';
import { proposeHooksTool } from './hooks-tool.ts';

export interface ToolHooks {
  /** Called for every progress notification of a running tool call. */
  onProgress?: (toolCallId: string, tool: string, p: ProgressInfo) => void;
  /** Called with every finished tool call (including Studio-side tools), so the Studio can build cards from the real output. */
  onResult?: (tool: string, input: unknown, output: unknown, signal?: AbortSignal) => Promise<void> | void;
}

/** The server's JSON Schema without the `$schema` keyword, which some providers reject. */
function cleanSchema(schema: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(schema).filter(([k]) => k !== '$schema'));
}

async function safely(hooks: ToolHooks, tool: string, input: unknown, output: unknown, signal?: AbortSignal): Promise<void> {
  try {
    await hooks.onResult?.(tool, input, output, signal);
  } catch {
    // a card that cannot be built must not fail the tool call the model is waiting for
  }
}
/**
 * One AI SDK tool per tool the router allows the model to use right now. Results go back to the model as the server's structured data,
 * or as { type: "error", error: { code, message, details } } so the model can explain the failure and choose a next step.
 * Nothing is thrown: a failed tool is an answer the model reads, not a crashed turn.
 */
export function buildAgentTools(router: Pick<McpRouter, 'agentToolDefs' | 'call'>, hooks: ToolHooks = {}): ToolSet {
  // Studio-side tools first: they run here, not on an MCP server. They only ever call allowlisted server tools.
  const hooksTool = proposeHooksTool(router);
  const baseExecute = hooksTool.execute!;
  const tools: ToolSet = {
    propose_hooks: {
      ...hooksTool,
      execute: async (input: never, opts: never) => {
        const output = await baseExecute(input, opts);
        await safely(hooks, 'propose_hooks', input, output, (opts as { abortSignal?: AbortSignal }).abortSignal);
        return output;
      },
    } as ToolSet[string],
  };
  for (const { serverId, def } of router.agentToolDefs()) {
    tools[def.name] = dynamicTool({
      description: def.description,
      inputSchema: jsonSchema(cleanSchema(def.inputSchema)),
      execute: async (input, { abortSignal, toolCallId }) => {
        const args = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
        const outcome = await router.call(serverId, def.name, args, {
          signal: abortSignal,
          onProgress: hooks.onProgress ? (p) => hooks.onProgress!(toolCallId, def.name, p) : undefined,
        });
        const output = outcome.ok ? outcome.data : { type: 'error', error: outcome.error };
        await safely(hooks, def.name, input, output, abortSignal);
        return output;
      },
    });
  }
  return tools;
}
