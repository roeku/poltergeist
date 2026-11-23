import { defineConfig } from 'drizzle-kit';

// `npm run db:generate -w apps/studio` writes SQL migrations into ./drizzle. They are applied by
// `npm run db:migrate -w apps/studio` on Neon, and automatically on PGlite during local development and tests.
export default defineConfig({
  schema: './src/lib/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL ?? '' },
});
