import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

export interface Connected {
  client: Client;
  close(): Promise<void>;
}

export async function connect(command: string, args: string[], env: Record<string, string> = {}): Promise<Connected> {
  const transport = new StdioClientTransport({
    command,
    args,
    env: { ...(process.env as Record<string, string>), ...env },
    stderr: 'ignore',
  });
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(transport);
  return { client, close: () => client.close() };
}

/**
 * Raw spawn that speaks minimal JSON-RPC and returns every stdout line, so tests can assert
 * stdout contains nothing but JSON-RPC messages (Req 3.4, 18.2).
 */
export async function rawStdoutLines(
  command: string,
  args: string[],
  requests: object[],
  env: Record<string, string> = {},
  settleMs = 1500,
): Promise<string[]> {
  const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d.toString()));
  const send = (m: object) => child.stdin.write(JSON.stringify(m) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } });
  await new Promise((r) => setTimeout(r, 400));
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  for (const r of requests) send(r);
  await new Promise((r) => setTimeout(r, settleMs));
  child.kill();
  return out.split('\n').filter((l) => l.trim().length > 0);
}
