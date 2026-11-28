/** scripts/m1/backup.sh with a stand-in rclone: what is staged, what is sent, and what is refused. */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const SCRIPT = join(ROOT, 'scripts/m1/backup.sh');
const hasSqlite = spawnSync('sqlite3', ['-version']).status === 0;

/** A fake rclone: answers listremotes and config show, copies `sync` sources for the state folder, records every call. */
function fakeRclone(dir: string, crypt = true): { bin: string; log: string; remote: string } {
  const log = join(dir, 'rclone-calls.log');
  const remote = join(dir, 'remote');
  const bin = join(dir, 'rclone');
  writeFileSync(
    bin,
    `#!/bin/bash
echo "$@" >> "${log}"
case "$1" in
  listremotes) echo "poltergeist-crypt:" ;;
  config) echo "[poltergeist-crypt]"; echo "type = ${crypt ? 'crypt' : 'drive'}" ;;
  sync)
    dest="${remote}/\${3#poltergeist-crypt:}"
    mkdir -p "$dest"
    case "$3" in *latest/state) cp -R "$2"/. "$dest"/ ;; esac ;;
esac
exit 0
`,
  );
  chmodSync(bin, 0o755);
  return { bin, log, remote };
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pg-backup-'));
  const data = join(dir, 'data');
  const ws = join(data, 'workspaces', 'wsA');
  for (const d of ['clips', 'uploads', 'cache', 'imports']) mkdirSync(join(ws, d), { recursive: true });
  writeFileSync(join(ws, 'clips', 'clip_1.mp4'), 'clip');
  writeFileSync(join(ws, 'uploads', 'big.mp4'), 'upload');
  writeFileSync(join(ws, 'imports', 'mine.mov'), 'mine');
  const mk = (path: string) => spawnSync('sqlite3', [path, 'PRAGMA journal_mode=WAL; CREATE TABLE t(x); INSERT INTO t VALUES (42);']);
  mk(join(ws, 'social.db'));
  mk(join(ws, 'cache', 'index.db'));
  const envFile = join(dir, '.env.local');
  writeFileSync(envFile, `POLTERGEIST_DATA_DIR=${data}\nPOLTERGEIST_SECRET_KEY=not-a-real-key\n`, { mode: 0o600 });
  return { dir, data, envFile, ws };
}

function run(dir: string, envFile: string, bin: string, extra: Record<string, string> = {}) {
  return spawnSync('bash', [SCRIPT], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, RCLONE_BIN: bin, POLTERGEIST_ENV_FILE: envFile, POLTERGEIST_LOG_DIR: join(dir, 'logs'), ...extra },
  });
}

describe.skipIf(!hasSqlite)('backup.sh', () => {
  it('stages a consistent copy of each database and the env file, and sends clips but not imports, uploads or cache', () => {
    const { dir, envFile } = setup();
    const r = fakeRclone(dir);
    const out = run(dir, envFile, r.bin);
    expect(out.status, out.stdout + out.stderr).toBe(0);
    const state = join(r.remote, 'latest/state');
    const copy = join(state, 'data/workspaces/wsA/social.db');
    expect(spawnSync('sqlite3', [copy, 'SELECT x FROM t']).stdout.toString().trim()).toBe('42');
    expect(existsSync(join(state, 'data/workspaces/wsA/cache/index.db'))).toBe(false);
    expect(existsSync(join(state, 'env/.env.local'))).toBe(true);
    const calls = readFileSync(r.log, 'utf8');
    expect(calls).toContain('--include workspaces/*/clips/**');
    expect(calls).not.toContain('uploads');
    expect(calls).toMatch(/--backup-dir poltergeist-crypt:archive\/\d{4}-\d\d-\d\d\/files/);
    expect(calls).toContain('delete poltergeist-crypt:archive --min-age 30d');
    expect(readFileSync(join(dir, 'logs/backup-last.txt'), 'utf8')).toMatch(/^ok .* databases=1/);
    expect(out.stdout + out.stderr).not.toContain('not-a-real-key');
  });

  it('adds uploads only when asked, and honours the retention setting', () => {
    const { dir, envFile } = setup();
    const r = fakeRclone(dir);
    expect(run(dir, envFile, r.bin, { BACKUP_INCLUDE_UPLOADS: '1', BACKUP_KEEP_DAYS: '7' }).status).toBe(0);
    const calls = readFileSync(r.log, 'utf8');
    expect(calls).toContain('--include workspaces/*/uploads/**');
    expect(calls).toContain('--min-age 7d');
  });

  it('refuses a remote that is not encrypted, and uploads nothing', () => {
    const { dir, envFile } = setup();
    const r = fakeRclone(dir, false);
    const out = run(dir, envFile, r.bin);
    expect(out.status).toBe(1);
    expect(out.stdout + out.stderr).toContain('not a crypt remote');
    expect(readFileSync(r.log, 'utf8')).not.toContain('sync');
    expect(readFileSync(join(dir, 'logs/backup-last.txt'), 'utf8')).toMatch(/^failed /);
  });

  it('fails clearly when rclone is missing or the data folder is gone', () => {
    const { dir, envFile } = setup();
    expect(run(dir, envFile, join(dir, 'nope')).stdout).toContain('rclone is not installed');
    const r = fakeRclone(dir);
    const out = run(dir, envFile, r.bin, { POLTERGEIST_DATA_DIR: join(dir, 'missing') });
    expect(out.status).toBe(1);
    expect(out.stdout).toContain('does not exist');
  });

  it('rejects a retention that is not a number', () => {
    const { dir, envFile } = setup();
    const r = fakeRclone(dir);
    expect(run(dir, envFile, r.bin, { BACKUP_KEEP_DAYS: '30; rm -rf /' }).status).toBe(1);
  });
});
