// Opens (and migrates) the database at argv[2]. Exit code 1 and a message on stderr if that fails.
import { openAndMigrate } from '../../src/db.ts';

try {
  openAndMigrate(process.argv[2]!, [
    { version: 1, sql: 'CREATE TABLE t (a TEXT); CREATE TABLE u (b TEXT);' },
    { version: 2, sql: 'ALTER TABLE t ADD COLUMN c TEXT;' },
  ]).close();
} catch (e) {
  process.stderr.write(`${(e as Error).message}\n`);
  process.exit(1);
}
