import { McpServer } from '@modelcontextprotocol/server';
import type { AppContext } from './context.ts';
import { registerTools } from './tools.ts';

export function createAnalyticsServer(ctx: AppContext): McpServer {
  const server = new McpServer({ name: 'mcp-analytics', version: '0.1.0' });
  registerTools(server, ctx);
  return server;
}
