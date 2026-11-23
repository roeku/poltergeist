// Runs the four MCP servers in Streamable HTTP mode on loopback, the way the hosted agent reaches them (design 14.2).
// Ports match apps/studio/src/lib/server-endpoints.ts. Tokens come from .env.local (npm run setup:env creates them).
//   npm run dev:servers
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env.local');
// Node's own parser, so quoted values ("./data") come out the same as with --env-file.
const fromFile = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
const env = { ...fromFile, ...process.env, POLTERGEIST_CALLBACK_HOSTS: process.env.POLTERGEIST_CALLBACK_HOSTS ?? '127.0.0.1,localhost' };
for (const k of ['POLTERGEIST_AGENT_TOKEN', 'POLTERGEIST_STUDIO_TOKEN']) {
  if (!env[k] || env[k].length < 32) {
    process.stderr.write(`${k} is missing. Run npm run setup:env first.\n`);
    process.exit(1);
  }
}
const servers = [
  ['media', 7801, 'uv', ['run', '--project', 'servers/mcp-media', 'mcp-media', '--transport=http', '--port=7801']],
  ['social', 7802, 'node', ['servers/mcp-social/src/index.ts', '--role=agent', '--transport=http', '--port=7802']],
  ['social-studio', 7803, 'node', ['servers/mcp-social/src/index.ts', '--role=studio', '--transport=http', '--port=7803']],
  ['analytics', 7804, 'node', ['servers/mcp-analytics/src/index.ts', '--transport=http', '--port=7804']],
];
const children = servers.map(([name, port, cmd, args]) => {
  const child = spawn(cmd, args, { cwd: root, env, stdio: ['ignore', 'inherit', 'pipe'] });
  child.stderr.on('data', (d) => process.stderr.write(String(d).replace(/^/gm, `[${name}] `)));
  child.on('exit', (code) => process.stderr.write(`[${name}] exited with ${code}\n`));
  process.stderr.write(`[${name}] http://127.0.0.1:${port}/mcp\n`);
  return child;
});
const stop = () => {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
