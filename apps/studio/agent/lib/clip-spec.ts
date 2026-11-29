/** The Clip_Spec tools' calls to the Studio (design 14.7). Identity and workspace come from the turn's auth; the Studio checks the role and every edit. */
import { studioUrl } from '../../src/lib/server-endpoints.ts';
export interface SpecCall {
  action: 'create' | 'get' | 'edit' | 'undo' | 'proxy';
  [k: string]: unknown;
}
export async function specCall(scope: { workspace: string; user: string; channel?: string | null }, body: SpecCall): Promise<Record<string, unknown>> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const res = await fetch(`${studioUrl()}/api/internal/clip-spec`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(scope.channel ? { 'x-poltergeist-channel': scope.channel } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
  }).catch(() => null);
  if (!res) return { type: 'error', error: { code: 'SERVER_UNAVAILABLE', message: 'The Studio could not be reached right now.' } };
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && json) return json;
  const e = (json as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
  return { type: 'error', error: { code: e?.code ?? 'ERROR', message: e?.message ?? `The Studio answered ${res.status}.`, ...(e?.details ? { details: e.details } : {}) } };
}
