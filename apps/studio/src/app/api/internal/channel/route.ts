import { brandForAgent } from '@/lib/brand';
import { getChannel } from '@/lib/channels';
import { formatsOfChannel } from '@/lib/formats';
import { jsonError, jsonOk } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { membership, WORKSPACE_ID_RE } from '@/lib/workspaces';
/** For the agent's get_channel tool and caption checks: one channel of a workspace the user belongs to (Req 28.6). */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const workspaceId = req.headers.get('x-poltergeist-workspace') ?? '';
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!WORKSPACE_ID_RE.test(workspaceId) || !(await membership(caller.userId, workspaceId))) return jsonError(403, 'FORBIDDEN', 'Not a member of that workspace.');
  const ch = await getChannel(workspaceId, id);
  return ch ? jsonOk({ channel: { ...ch, formats: await formatsOfChannel(workspaceId, ch.id), brand: await brandForAgent(workspaceId, ch.id) } }) : jsonError(404, 'NOT_FOUND', 'Unknown channel.');
}
