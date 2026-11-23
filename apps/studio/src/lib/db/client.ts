/**
 * Studio database. `DATABASE_URL` set: Neon over HTTP (migrations applied with `npm run db:migrate`).
 * Not set: PGlite, embedded Postgres in a folder under the data directory, migrated automatically on first use.
 * `POLTERGEIST_PG=memory` keeps PGlite in memory (tests).
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { neon } from '@neondatabase/serverless';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-http';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { schema } from './schema.ts';
import { dataDir, repoRoot } from '../paths.ts';

type Drizzle = PgliteDatabase<typeof schema>;

interface DbState {
  db: Drizzle;
  ready: Promise<void>;
  kind: 'neon' | 'pglite';
  close?: () => Promise<void>;
}

const g = globalThis as unknown as { __poltergeistPg?: DbState };

export function migrationsFolder(): string {
  return join(repoRoot(), 'apps', 'studio', 'drizzle');
}

function create(): DbState {
  const url = process.env.POLTERGEIST_PG === 'memory' ? undefined : process.env.DATABASE_URL?.trim();
  if (url) {
    // Both drivers expose the same query builder; the PGlite type stands in for either.
    const db = drizzleNeon({ client: neon(url), schema }) as unknown as Drizzle;
    return { db, ready: Promise.resolve(), kind: 'neon' };
  }
  let client: PGlite;
  if (process.env.POLTERGEIST_PG === 'memory') {
    client = new PGlite();
  } else {
    // Resolved from the repo root like every other Studio path, so `./data` means the root data folder.
    const dir = join(dataDir(), 'studio-pg');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    client = new PGlite(dir);
  }
  const db = drizzlePglite({ client, schema });
  const ready = migrate(db, { migrationsFolder: migrationsFolder() });
  return { db, ready, kind: 'pglite', close: () => client.close() };
}

function state(): DbState {
  g.__poltergeistPg ??= create();
  return g.__poltergeistPg;
}

/** The database, after migrations on PGlite have finished. */
export async function getDb(): Promise<Drizzle> {
  const s = state();
  await s.ready;
  return s.db;
}

/**
 * The same database for code that needs it synchronously (the Better Auth adapter is built once at import).
 * Every query it makes waits for PGlite migrations, because Better Auth routes call `getDb()` first.
 */
export const db: Drizzle = new Proxy({} as Drizzle, {
  get(_t, prop, receiver) {
    return Reflect.get(state().db, prop, receiver);
  },
});

export function databaseKind(): 'neon' | 'pglite' {
  return state().kind;
}

/** Tests only: drop the in-memory database so the next test starts empty. */
export async function resetDbForTests(): Promise<void> {
  const s = g.__poltergeistPg;
  g.__poltergeistPg = undefined;
  await s?.close?.();
}
