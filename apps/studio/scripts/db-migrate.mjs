// Applies the SQL migrations in ./drizzle to the Postgres in DATABASE_URL (Neon in production).
import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { migrate } from 'drizzle-orm/neon-http/migrator';

const url = process.env.DATABASE_URL?.trim();
if (!url) {
  process.stderr.write('DATABASE_URL is not set. Run this with the Neon connection string, for example via `vercel env run`.\n');
  process.exit(1);
}
await migrate(drizzle({ client: neon(url) }), { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
process.stderr.write('migrations applied\n');
