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
  // Waits for responses instead of fixed sleeps, so a busy machine (the full verify run) does not lose lines.
  const answered = (id: unknown) =>
    out.split('\n').some((l) => {
      try {
        const m = JSON.parse(l) as { id?: unknown; result?: unknown; error?: unknown };
        return m.id === id && ('result' in m || 'error' in m);
      } catch {
        return false;
      }
    });
  const waitFor = async (ids: unknown[], deadlineMs: number) => {
    const end = Date.now() + deadlineMs;
    while (Date.now() < end && !ids.every(answered)) await new Promise((r) => setTimeout(r, 25));
  };
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } });
  await waitFor([1], 15_000);
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  for (const r of requests) send(r);
  const ids = requests.map((r) => (r as { id?: unknown }).id).filter((id) => id !== undefined);
  await waitFor(ids, 15_000);
  // A short settle still catches anything a server writes right after answering.
  await new Promise((r) => setTimeout(r, Math.min(settleMs, 300)));
  child.kill();
  return out.split('\n').filter((l) => l.trim().length > 0);
}
