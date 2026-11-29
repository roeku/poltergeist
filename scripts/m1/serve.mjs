// Runs one hosted MCP server in the foreground with the repo's .env.local, for launchd (task 35.1).
//   node scripts/m1/serve.mjs media|social|social-studio|analytics|render
// launchd restarts it when it exits. Logs go to stderr, which the launchd job writes to ~/Library/Logs/poltergeist/.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const envFile = join(root, '.env.local');
if (!existsSync(envFile)) {
  process.stderr.write(`${envFile} is missing. Run scripts/m1/setup.sh first.\n`);
  process.exit(78); // EX_CONFIG: launchd keeps retrying, the log says why
}
const env = { ...process.env, ...parseEnv(readFileSync(envFile, 'utf8')) };
const base = Number(env.POLTERGEIST_DEV_PORT_BASE) || 7801;
const SERVERS = {
  media: ['uv', ['run', '--project', 'servers/mcp-media', 'mcp-media', '--transport=http', `--port=${base}`]],
  social: ['node', ['servers/mcp-social/src/index.ts', '--role=agent', '--transport=http', `--port=${base + 1}`]],
  'social-studio': ['node', ['servers/mcp-social/src/index.ts', '--role=studio', '--transport=http', `--port=${base + 2}`]],
  analytics: ['node', ['servers/mcp-analytics/src/index.ts', '--transport=http', `--port=${base + 3}`]],
  render: ['node', ['servers/render-worker/src/index.ts', '--transport=http', `--port=${base + 4}`]],
};
const name = process.argv[2];
const spec = SERVERS[name];
if (!spec) {
  process.stderr.write(`usage: serve.mjs ${Object.keys(SERVERS).join('|')}\n`);
  process.exit(64);
}
const child = spawn(spec[0], spec[1], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit'] });
const stop = (sig) => child.kill(sig);
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
