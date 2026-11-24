/**
 * True when sign-in can work: a secret and a real Postgres (`DATABASE_URL`). PGlite backs local mode only, because it
 * cannot be shared with the eve process. Production without sign-in refuses every request (see viewer.ts).
 * Kept apart from auth.ts so modules the auth hooks use can read it without an import cycle.
 */
export function authConfigured(): boolean {
  return (process.env.BETTER_AUTH_SECRET?.length ?? 0) >= 32 && Boolean(process.env.DATABASE_URL?.trim());
}
