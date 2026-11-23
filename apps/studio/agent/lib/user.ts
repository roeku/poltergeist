/**
 * The user the eve turn runs as, sent to the MCP servers as `x-poltergeist-user`. It comes from the channel's route auth
 * (the Better Auth session or local development), never from tool input, so the model cannot choose it (Req 20.5).
 */
const USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

interface SessionLike {
  session: { auth: { current?: { principalId?: string; principalType?: string } | null } };
}

/** eve's `localDev()` stand-in caller. It only exists on a local development server and maps to our single local user. */
const LOCAL_DEV_PRINCIPAL = 'local-dev';

export function currentUser(ctx: SessionLike): string {
  const p = ctx.session.auth.current;
  if (p?.principalId === LOCAL_DEV_PRINCIPAL) return 'local';
  if (!p || p.principalType !== 'user' || !p.principalId || !USER_ID_RE.test(p.principalId)) {
    throw new Error('UNAUTHENTICATED: this turn has no signed-in user');
  }
  return p.principalId;
}

export function userHeader(ctx: SessionLike): Record<string, string> {
  return { 'x-poltergeist-user': currentUser(ctx) };
}
