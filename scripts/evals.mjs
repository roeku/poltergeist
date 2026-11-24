// Runs the agent evals (Req 27.2, 27.3, design 14.12).
//
//   npm run eval        Offline. Starts the four servers (demo mode, a throwaway data folder), then runs evals/offline on
//                       eve's own local agent host with the scripted model (POLTERGEIST_EVAL_MODEL=mock), then stops all.
//                       No model key, no network beyond loopback.
//   npm run eval:live   Live. Runs evals/live against a Studio you already have running (default http://127.0.0.1:3000,
//                       or --url <origin>), using the model saved in its Settings. Needs `npm run dev:servers` and
//                       `npm run dev` running, and costs a few model calls on your key.
//
// Never touches your own data folder: the offline run uses a temporary one, and the live evals create no drafts.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const studio = join(root, 'apps/studio');
const args = process.argv.slice(2);
const live = args.includes('--live');
const urlArg = args.indexOf('--url');
const passThrough = args.filter((a, i) => a !== '--live' && a !== '--url' && args[i - 1] !== '--url');

const children = [];
function start(name, cmd, cmdArgs, cwd, env) {
  const child = spawn(cmd, cmdArgs, { cwd, env, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let tail = '';
  child.stderr.on('data', (d) => (tail = (tail + d).slice(-4000)));
  child.on('exit', (code) => {
    if (code && !stopping) process.stderr.write(`[${name}] exited with ${code}\n${tail}\n`);
  });
  children.push(child);
  return child;
}
let stopping = false;
function stopAll() {
  stopping = true;
  for (const c of children) {
    try {
      process.kill(-c.pid, 'SIGTERM'); // the whole group: next dev and uv start their own children
    } catch {
      // already gone
    }
  }
}
process.on('SIGINT', () => {
  stopAll();
  process.exit(130);
});

async function waitFor(url, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${url} did not answer within ${ms / 1000} s`);
}

async function waitForPorts(base, ms) {
  const until = Date.now() + ms;
  const pending = new Set([0, 1, 2, 3].map((i) => base + i));
  while (Date.now() < until && pending.size) {
    for (const port of [...pending]) {
      // Each server answers its MCP path; any HTTP answer means it is listening.
      const r = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'GET' }).catch(() => null);
      if (r) pending.delete(port);
    }
    if (pending.size) await new Promise((res) => setTimeout(res, 500));
  }
  if (pending.size) throw new Error(`servers on ${[...pending].join(', ')} did not start`);
}

function runEve(dir, url, env = process.env) {
  return new Promise((resolveRun) => {
    const p = spawn('npx', ['eve', 'eval', dir, ...(url ? ['--url', url] : []), ...passThrough], { cwd: studio, stdio: 'inherit', env });
    p.on('exit', (code) => resolveRun(code ?? 1));
  });
}

let code = 1;
let data = null;
try {
  if (live) {
    const url = (urlArg >= 0 ? args[urlArg + 1] : null) ?? 'http://127.0.0.1:3000';
    await waitFor(`${url}/eve/v1/health`, 10_000).catch(() => {
      throw new Error(`No Studio at ${url}. Start npm run dev:servers and npm run dev first, or pass --url.`);
    });
    code = await runEve('live', url);
  } else {
    data = mkdtempSync(join(tmpdir(), 'pg-evals-'));
    const base = 20000 + Math.floor(Math.random() * 9000);
    const env = {
      ...process.env,
      POLTERGEIST_DATA_DIR: data,
      POLTERGEIST_DEV_PORT_BASE: String(base),
      POLTERGEIST_DEMO: '1',
      POLTERGEIST_EVAL_MODEL: 'mock',
    };
    for (const k of ['DATABASE_URL', 'BETTER_AUTH_SECRET', 'POLTERGEIST_OUTPUT_DIR', 'POLTERGEIST_SERVER_ORIGIN']) delete env[k];
    start('servers', process.execPath, ['scripts/dev-servers.mjs'], root, env);
    process.stderr.write(`evals: starting servers on ${base}-${base + 3}\n`);
    await waitForPorts(base, 60_000);
    // No --url: eve eval starts its own agent host with this environment. A Studio started here would instead reuse the
    // agent of any `npm run dev` already running in apps/studio (eve shares one dev host per folder).
    code = await runEve('offline', null, env);
  }
} catch (e) {
  process.stderr.write(`evals: ${e instanceof Error ? e.message : String(e)}\n`);
} finally {
  stopAll();
  if (data) rmSync(data, { recursive: true, force: true });
}
process.exit(code);
