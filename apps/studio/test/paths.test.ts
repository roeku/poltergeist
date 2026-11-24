import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { repoRoot, resetRepoRootCache } from '../src/lib/paths.ts';
describe('repoRoot', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    resetRepoRootCache();
  });
  it('finds the checkout from apps/studio', () => {
    resetRepoRootCache();
    expect(repoRoot()).toMatch(/poltergeist$/);
  });
  it('falls back to the function folder on Vercel, where the checkout is not deployed, and fails clearly elsewhere', () => {
    const bare = mkdtempSync(`${tmpdir()}/pg-fn-`);
    vi.spyOn(process, 'cwd').mockReturnValue(bare);
    vi.stubEnv('POLTERGEIST_ROOT', '');
    vi.stubEnv('VERCEL', '');
    resetRepoRootCache();
    expect(() => repoRoot()).toThrow(/repo root/);
    vi.stubEnv('VERCEL', '1');
    resetRepoRootCache();
    expect(repoRoot()).toBe(bare);
  });
});
