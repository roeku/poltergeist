import { callerFor } from '@/lib/hosted/mcp';
import { jsonError, jsonOk } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { showData, SHOW_KINDS } from '@/lib/show-data';
import { isRole, membership, WORKSPACE_ID_RE } from '@/lib/workspaces';
/**
 * For the agent's show tools. The workspace and user come from headers the agent's turn auth set, never from the query.
 * The caller must belong to the workspace; the role is read from the membership, not taken from the request.
 */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const workspaceId = req.headers.get('x-poltergeist-workspace') ?? '';
  const ws = WORKSPACE_ID_RE.test(workspaceId) ? await membership(caller.userId, workspaceId) : null;
  if (!ws || !isRole(ws.role)) return jsonError(403, 'FORBIDDEN', 'Not a member of that workspace.');
  const params = new URL(req.url).searchParams;
  const kind = SHOW_KINDS.find((k) => k === params.get('kind'));
  if (!kind) return jsonError(400, 'INVALID_INPUT', 'Unknown card.');
  const channel = req.headers.get('x-poltergeist-channel');
  const r = await showData(kind, { workspaceId, userId: caller.userId, role: ws.role, caller: callerFor(workspaceId), channelId: channel && /^ch_[0-9a-f]{20}$/.test(channel) ? channel : null }, params);
  return r.ok ? jsonOk(r.data) : jsonError(r.status, r.code, r.message);
}
