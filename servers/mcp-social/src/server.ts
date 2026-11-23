import { McpServer } from '@modelcontextprotocol/server';
import type { AppContext } from './context.ts';
import { registerAgentTools } from './tools/agent.ts';
import { registerStudioTools } from './tools/studio.ts';

export function createSocialServer(ctx: AppContext): McpServer {
  const server = new McpServer({ name: `mcp-social-${ctx.role}`, version: '0.1.0' });
  registerAgentTools(server, ctx);
  if (ctx.role === 'studio') registerStudioTools(server, ctx);
  return server;
}
