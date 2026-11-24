import Database from 'better-sqlite3';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type Db = Database.Database;
export interface Migration {
  version: number;
  sql: string;
  /** Run with foreign keys off (for table rebuilds). References are checked before the migration commits. */
  foreignKeysOff?: boolean;
}

const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));
const sleepSync = (ms: number): void => void Atomics.wait(sleepBuffer, 0, 0, ms);

/**
 * Switching a fresh database to WAL needs an exclusive lock, and SQLite can answer "database is locked" immediately instead of
 * waiting when another process is doing the same thing. Two servers start against one file (social agent and studio role), so retry.
 */
function retryWhileLocked<T>(fn: () => T, budgetMs = 5000): T {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    try {
      return fn();
    } catch (e) {
      if (!/database is locked|SQLITE_BUSY/i.test(String((e as Error).message)) || Date.now() > deadline) throw e;
      sleepSync(20 + Math.floor(Math.random() * 30));
    }
  }
}

function applyPragmas(db: Db): void {
  db.pragma('busy_timeout = 5000'); // first, so every later statement waits for a lock instead of failing
  retryWhileLocked(() => db.pragma('journal_mode = WAL'));
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
}

/**
 * Opens (creating if needed), applies pragmas, and runs pending migrations, each in its own BEGIN IMMEDIATE transaction.
 * Safe to call from several processes at once: the version is re-read INSIDE the write lock, so a process that waited for
 * another one's migration sees it is already applied and skips it.
 */
export function openAndMigrate(path: string, migrations: Migration[]): Db {
  if (path !== ':memory:') {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const db = new Database(path);
  try {
    applyPragmas(db);
    const latest = migrations.reduce((m, x) => Math.max(m, x.version), 0);
    const current = db.pragma('user_version', { simple: true }) as number;
    if (current > latest) throw new Error(`database is newer (v${current}) than this server (v${latest})`);
    for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
      if (m.version <= current) continue;
      // A table rebuild (SQLite's documented procedure) needs foreign keys off, which only changes outside a
      // transaction. The migration must leave every reference valid: it is checked before the commit.
      if (m.foreignKeysOff) db.pragma('foreign_keys = OFF');
      try {
        retryWhileLocked(() =>
          db
            .transaction(() => {
              const now = db.pragma('user_version', { simple: true }) as number;
              if (now >= m.version) return; // another process applied it while we waited for the lock
              db.exec(m.sql);
              if (m.foreignKeysOff) {
                const broken = db.pragma('foreign_key_check') as unknown[];
                if (broken.length) throw new Error(`migration ${m.version} left ${broken.length} broken foreign key reference(s)`);
              }
              db.pragma(`user_version = ${Number(m.version)}`);
            })
            .immediate(),
        );
      } finally {
        if (m.foreignKeysOff) db.pragma('foreign_keys = ON');
      }
    }
    if (path !== ':memory:') chmodSync(path, 0o600);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

/** Entry-point helper: exit 1 with a stderr reason if the database cannot be opened or migrated. */
export function openOrExit(path: string, migrations: Migration[]): Db {
  try {
    return openAndMigrate(path, migrations);
  } catch (e) {
    process.stderr.write(`migration failed: ${(e as Error).message}\n`);
    process.exit(1);
  }
}

/** Read-only connection for reading another server's views. Does not create or migrate. */
export function openReadOnly(path: string): Db {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  return db;
}
