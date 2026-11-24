import { WORKSPACE_COOKIE } from './workspaces.ts';
/** Remembers the chosen workspace for a year. It only selects among the user's memberships; it grants nothing. */
export function workspaceCookieHeader(id: string): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `${WORKSPACE_COOKIE}=${encodeURIComponent(id)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`;
}
