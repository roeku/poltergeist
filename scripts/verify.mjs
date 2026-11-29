// Runs every check. Stops at the first failure and prints which step failed.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

const steps = [];
const add = (name, cmd, args, cwd = '.') => steps.push({ name, cmd, args, cwd });

add('skills in sync', process.execPath, ['scripts/sync-skills.mjs', '--check']);
for (const dir of existsSync('servers') ? readdirSync('servers') : []) {
  const p = `servers/${dir}`;
  if (existsSync(`${p}/tsconfig.json`)) add(`tsc ${p}`, 'npx', ['tsc', '--noEmit', '-p', p]);
}
for (const dir of existsSync('packages') ? readdirSync('packages') : []) {
  const p = `packages/${dir}`;
  if (existsSync(`${p}/tsconfig.json`)) add(`tsc ${p}`, 'npx', ['tsc', '--noEmit', '-p', p]);
}
add('eslint servers', 'npx', ['eslint', 'servers', 'packages']);
add('vitest', 'npx', ['vitest', 'run']);
if (existsSync('apps/studio/package.json')) {
  add('tsc studio', 'npx', ['tsc', '--noEmit', '-p', 'apps/studio']);
  add('eslint studio', 'npm', ['run', 'lint', '-w', 'apps/studio']);
}
if (existsSync('apps/studio/evals')) add('offline evals', process.execPath, ['scripts/evals.mjs']);
if (existsSync('servers/mcp-media/pyproject.toml')) {
  add('ruff mcp-media', 'uv', ['run', '--project', 'servers/mcp-media', 'ruff', 'check', 'servers/mcp-media']);
  add('pytest mcp-media', 'uv', ['run', '--directory', 'servers/mcp-media', 'pytest', '-q']);
}

for (const s of steps) {
  process.stdout.write(`\n=== ${s.name}\n`);
  const r = spawnSync(s.cmd, s.args, { cwd: s.cwd, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`\nverify FAILED at: ${s.name}`);
    process.exit(r.status ?? 1);
  }
}
console.log('\nverify OK');
