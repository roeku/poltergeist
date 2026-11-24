/**
 * Who an eve turn runs as, and in which workspace (Req 20.5, 28.4). Both come from the channel's route auth (the Better
 * Auth session plus the Studio's membership check, or local development), never from tool input, so the model cannot
 * choose them. The servers get the workspace as `x-poltergeist-workspace` and the user as `x-poltergeist-user`.
 */
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
interface Principal {
  principalId?: string;
  principalType?: string;
  attributes?: Record<string, unknown>;
}
interface SessionLike {
  session: { auth: { current?: Principal | null; initiator?: Principal | null } };
}
/** eve's `localDev()` stand-in caller. It only exists on a local development server and maps to our single local user. */
const LOCAL_DEV_PRINCIPAL = 'local-dev';
export function currentUser(ctx: SessionLike): string {
  const p = ctx.session.auth.current;
  if (p?.principalId === LOCAL_DEV_PRINCIPAL) return 'local';
  if (!p || p.principalType !== 'user' || !p.principalId || !ID_RE.test(p.principalId)) {
    throw new Error('UNAUTHENTICATED: this turn has no signed-in user');
  }
  return p.principalId;
}
const workspaceOf = (p: Principal | null | undefined): string | null => {
  const w = p?.attributes?.workspaceId;
  return typeof w === 'string' && ID_RE.test(w) ? w : null;
};
/**
 * The workspace the turn acts in: the one the channel's membership check admitted for this request. A séance stays in
 * the workspace it started in, so a turn sent from another workspace (a stale browser tab) is refused.
 */
export function currentWorkspace(ctx: SessionLike): string {
  const user = currentUser(ctx);
  if (user === 'local') return 'local';
  const now = workspaceOf(ctx.session.auth.current);
  if (!now) throw new Error('UNAUTHENTICATED: this turn has no workspace');
  const started = workspaceOf(ctx.session.auth.initiator);
  if (started && started !== now) throw new Error('WORKSPACE_MISMATCH: this séance belongs to another workspace. Switch back to it to continue.');
  return now;
}
export function scopeHeaders(ctx: SessionLike): Record<string, string> {
  return { 'x-poltergeist-workspace': currentWorkspace(ctx), 'x-poltergeist-user': currentUser(ctx) };
}
/** The séance's channel, which the channel's auth confirmed belongs to this turn's workspace, or null (unsorted). */
export function currentChannel(ctx: SessionLike): string | null {
  const c = ctx.session.auth.current?.attributes?.channelId;
  return typeof c === 'string' && /^ch_[0-9a-f]{20}$/.test(c) ? c : null;
}
