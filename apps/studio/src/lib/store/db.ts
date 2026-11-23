import { join } from 'node:path';
import { openAndMigrate, type Db } from '@poltergeist/shared/db';
import { dataDir } from '../paths.ts';
import { MIGRATIONS } from './migrations.ts';

type G = typeof globalThis & { __poltergeistStudioDb?: Db };

/** One connection per process, kept on globalThis so dev hot reload does not open a new one each time. */
export function studioDb(): Db {
  const g = globalThis as G;
  if (!g.__poltergeistStudioDb) g.__poltergeistStudioDb = openAndMigrate(join(dataDir(), 'studio.db'), MIGRATIONS);
  return g.__poltergeistStudioDb;
}

export function closeStudioDb(): void {
  const g = globalThis as G;
  g.__poltergeistStudioDb?.close();
  g.__poltergeistStudioDb = undefined;
}
