import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { userDataDir } from '../src/http.ts';
describe('workspace data folders (Req 28.4)', () => {
  it('uses <base>/workspaces/<id>, moving a folder from before workspaces once', () => {
    const base = mkdtempSync(join(tmpdir(), 'pg-dirs-'));
    mkdirSync(join(base, 'users', 'u1'), { recursive: true });
    writeFileSync(join(base, 'users', 'u1', 'social.db'), 'old');
    const dir = userDataDir(base, 'u1');
    expect(dir).toBe(join(base, 'workspaces', 'u1'));
    expect(readFileSync(join(dir, 'social.db'), 'utf8')).toBe('old');
    expect(existsSync(join(base, 'users', 'u1'))).toBe(false);
    expect(userDataDir(base, 'ws_team')).toBe(join(base, 'workspaces', 'ws_team'));
    expect(() => userDataDir(base, '../etc')).toThrow(/invalid/);
  });
});
