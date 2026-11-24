import { getChannel } from '@/lib/channels';
import { jsonError, jsonOk } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { currentWorkspace, WORKSPACE_ID_RE } from '@/lib/workspaces';
/**
 * For the agent's channel auth (Req 28.4, 28.6): which workspace a signed-in user's request acts in, their role there, and
 * the séance's channel if the browser named one that belongs to that workspace. The workspace the browser asked for is
 * used only if the user is a member; otherwise their personal workspace.
 */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const q = new URL(req.url).searchParams;
  const asked = q.get('workspace') ?? undefined;
  if (asked !== undefined && !WORKSPACE_ID_RE.test(asked)) return jsonError(400, 'INVALID_INPUT', 'Invalid workspace.');
  const ws = await currentWorkspace(caller.userId, asked);
  const channelId = q.get('channel');
  const ch = channelId ? await getChannel(ws.id, channelId) : null;
  return jsonOk({ workspaceId: ws.id, role: ws.role, name: ws.name, channel: ch ? { id: ch.id, name: ch.name } : null });
}
