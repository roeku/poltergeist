// Runs the five MCP servers in Streamable HTTP mode on loopback, the way the hosted agent reaches them (design 14.2).
// Ports match apps/studio/src/lib/server-endpoints.ts (POLTERGEIST_DEV_PORT_BASE, default 7801). Tokens come from .env.local (npm run setup:env creates them).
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
const base = Number(env.POLTERGEIST_DEV_PORT_BASE) || 7801;
const servers = [
  ['media', base, 'uv', ['run', '--project', 'servers/mcp-media', 'mcp-media', '--transport=http', `--port=${base}`]],
  ['social', base + 1, 'node', ['servers/mcp-social/src/index.ts', '--role=agent', '--transport=http', `--port=${base + 1}`]],
  ['social-studio', base + 2, 'node', ['servers/mcp-social/src/index.ts', '--role=studio', '--transport=http', `--port=${base + 2}`]],
  ['analytics', base + 3, 'node', ['servers/mcp-analytics/src/index.ts', '--transport=http', `--port=${base + 3}`]],
  ['render', base + 4, 'node', ['servers/render-worker/src/index.ts', '--transport=http', `--port=${base + 4}`]],
];
const children = servers.map(([name, port, cmd, args]) => {
  const child = spawn(cmd, args, { cwd: root, env, stdio: ['ignore', 'inherit', 'pipe'] });
  child.stderr.on('data', (d) => process.stderr.write(String(d).replace(/^/gm, `[${name}] `)));
  child.on('exit', (code) => process.stderr.write(`[${name}] exited with ${code}\n`));
  process.stderr.write(`[${name}] http://127.0.0.1:${port}/mcp\n`);
  return child;
});
// Scheduled posts (Req 29.4): Vercel Cron runs this in production; locally the Studio's cron route is called every minute.
// It answers 401 until the Studio is up and running locally without sign-in, which is fine: the next tick tries again.
const studio = (env.POLTERGEIST_STUDIO_INTERNAL_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const tick = setInterval(() => {
  fetch(`${studio}/api/cron/publish`, { headers: env.CRON_SECRET ? { authorization: `Bearer ${env.CRON_SECRET}` } : {} })
    .then(async (r) => {
      const body = r.ok ? await r.json() : null;
      if (body?.claimed) process.stderr.write(`[scheduler] ${JSON.stringify(body)}\n`);
    })
    .catch(() => undefined);
}, 60_000);
const stop = () => {
  clearInterval(tick);
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
