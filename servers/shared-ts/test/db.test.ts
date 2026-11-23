import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openAndMigrate, openReadOnly } from '../src/db.ts';

const tmp = () => join(mkdtempSync(join(tmpdir(), 'pg-db-')), 'x.db');

describe('db', () => {
  it('applies pragmas and migrations in order', () => {
    const db = openAndMigrate(tmp(), [
      { version: 2, sql: 'ALTER TABLE t ADD COLUMN b TEXT;' },
      { version: 1, sql: 'CREATE TABLE t (a TEXT);' },
    ]);
    expect(db.pragma('user_version', { simple: true })).toBe(2);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    db.close();
  });

  it('leaves the database unchanged when a migration fails', () => {
    const p = tmp();
    openAndMigrate(p, [{ version: 1, sql: 'CREATE TABLE t (a TEXT);' }]).close();
    expect(() =>
      openAndMigrate(p, [
        { version: 1, sql: 'CREATE TABLE t (a TEXT);' },
        { version: 2, sql: 'CREATE TABLE half (x TEXT); SELECT nonsense FROM nowhere;' },
      ]),
    ).toThrow();
    const ro = openReadOnly(p);
    expect(ro.pragma('user_version', { simple: true })).toBe(1);
    expect(ro.prepare("SELECT name FROM sqlite_master WHERE name='half'").get()).toBeUndefined();
    ro.close();
  });

  it('refuses a database newer than the server', () => {
    const p = tmp();
    openAndMigrate(p, [{ version: 3, sql: 'CREATE TABLE t (a TEXT);' }]).close();
    expect(() => openAndMigrate(p, [{ version: 1, sql: 'CREATE TABLE t (a TEXT);' }])).toThrow(/newer/);
  });

  it('creates files with mode 0600 and read-only handles cannot write', () => {
    const p = tmp();
    openAndMigrate(p, [{ version: 1, sql: 'CREATE TABLE t (a TEXT);' }]).close();
    expect(statSync(p).mode & 0o777).toBe(0o600);
    const ro = openReadOnly(p);
    expect(() => ro.exec("INSERT INTO t VALUES ('x')")).toThrow();
    ro.close();
  });
});
