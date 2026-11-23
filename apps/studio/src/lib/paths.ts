import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Env } from './env.ts';

let cachedRoot: string | undefined;

/** The repo root: where `.kiro/settings/mcp.json` lives. The Studio runs from apps/studio, so we walk up. */
export function repoRoot(): string {
  if (cachedRoot) return cachedRoot;
  const override = process.env.POLTERGEIST_ROOT;
  if (override) return (cachedRoot = resolve(override));
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, '.kiro', 'settings', 'mcp.json'))) return (cachedRoot = dir);
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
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
