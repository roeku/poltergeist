import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openReadOnly } from '../src/db.ts';

const SCRIPT = new URL('./fixtures/open-db.ts', import.meta.url).pathname;

function open(path: string): Promise<{ code: number | null; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [SCRIPT, path], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('exit', (code) => resolve({ code, err: err.trim() }));
  });
}

describe('several processes opening one fresh database at once', () => {
  it('all succeed, and the migrations run exactly once', async () => {
    const failures: string[] = [];
    for (let round = 0; round < 12; round++) {
      const path = join(mkdtempSync(join(tmpdir(), 'pg-race-')), 'x.db');
      // social (agent role) and social (studio role) start together against the same file, so this is the real situation
      const results = await Promise.all([open(path), open(path), open(path)]);
      for (const r of results) if (r.code !== 0) failures.push(r.err);
      const db = openReadOnly(path);
      expect(db.pragma('user_version', { simple: true })).toBe(2);
      expect((db.prepare('PRAGMA table_info(t)').all() as { name: string }[]).map((c) => c.name)).toEqual(['a', 'c']);
      db.close();
    }
    expect(failures).toEqual([]);
  }, 60_000);
});
