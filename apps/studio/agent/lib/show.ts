/**
 * The agent's read-only "show" tools ask the Studio for what a card will show. The workspace, user and channel come
 * from the turn's auth (agent/lib/user.ts), never from tool input. The answer is a summary with no tokens or secrets.
 */
import { studioUrl } from '../../src/lib/server-endpoints.ts';
import { currentChannel, currentUser, currentWorkspace } from './user.ts';
type Ctx = Parameters<typeof currentUser>[0];
export async function showFromStudio(ctx: Ctx, kind: string, query: Record<string, string | undefined> = {}): Promise<Record<string, unknown>> {
  const url = new URL(`${studioUrl()}/api/internal/show`);
  url.searchParams.set('kind', kind);
  for (const [k, v] of Object.entries(query)) if (v) url.searchParams.set(k, v);
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const channel = currentChannel(ctx);
  const res = await fetch(url, {
    headers: {
      'x-poltergeist-workspace': currentWorkspace(ctx),
      'x-poltergeist-user': currentUser(ctx),
      ...(channel ? { 'x-poltergeist-channel': channel } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    cache: 'no-store',
    redirect: 'error',
  }).catch(() => null);
  if (!res) return { type: 'error', error: { code: 'SERVER_UNAVAILABLE', message: 'The Studio could not be reached.' } };
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !body) {
    const e = (body?.error ?? {}) as { code?: string; message?: string };
    return { type: 'error', error: { code: e.code ?? 'SERVER_UNAVAILABLE', message: e.message ?? 'That could not be read right now.' } };
  }
  return body;
}
