/**
 * eve's dev server reads `.env.local` from the agent's app folder (apps/studio), but this repo keeps it at the root next to
 * .kiro/ and data/. Outside Vercel, load the root file too. Values already in the environment always win.
 * Imported first by every agent module that reads configuration at load time.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

function repoRoot(): string | null {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, '.kiro', 'settings', 'mcp.json'))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

if (!process.env.VERCEL) {
  const root = repoRoot();
  const file = root ? join(root, '.env.local') : null;
  if (file && existsSync(file)) {
    const before = { ...process.env };
    process.loadEnvFile(file);
    for (const [k, v] of Object.entries(before)) process.env[k] = v; // never override what was already set
  }
}

export {};
