import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Env } from './env.ts';

let cachedRoot: string | undefined;

const isRepoRoot = (dir: string): boolean => {
  if (existsSync(join(dir, '.kiro', 'settings', 'mcp.json'))) return true;
  try {
    return (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string }).name === 'poltergeist';
  } catch {
    return false;
  }
};
/**
 * The repo root: where `.kiro/settings/mcp.json` or the root `package.json` lives. The Studio runs from apps/studio, so we
 * walk up. A Vercel function carries neither (its media and data live on the server host), so there the function's own
 * folder stands in, and paths that would point into the checkout, such as the sample video, simply do not exist.
 */
export function repoRoot(): string {
  if (cachedRoot) return cachedRoot;
  const override = process.env.POLTERGEIST_ROOT;
  if (override) return (cachedRoot = resolve(override));
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (isRepoRoot(dir)) return (cachedRoot = dir);
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (process.env.VERCEL) return (cachedRoot = process.cwd());
  throw new Error('Could not find the repo root (.kiro/settings/mcp.json). Set POLTERGEIST_ROOT.');
}

export function resetRepoRootCache(): void {
  cachedRoot = undefined;
}

/** Relative paths in env vars are relative to the repo root, the same working directory the MCP servers get. */
export function resolveFromRoot(p: string, root = repoRoot()): string {
  return isAbsolute(p) ? p : resolve(root, p);
}

export function dataDir(env: Env = process.env, root = repoRoot()): string {
  return resolveFromRoot(env.POLTERGEIST_DATA_DIR || './data', root);
}

export function outputDir(env: Env = process.env, root = repoRoot()): string {
  return resolveFromRoot(env.POLTERGEIST_OUTPUT_DIR || join(dataDir(env, root), 'clips'), root);
}
