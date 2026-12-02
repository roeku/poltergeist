import { explainerLookFor, mediaBrandFor, narrationVoiceForChannel } from '@/lib/brand';
import { getChannel, isChannelId } from '@/lib/channels';
import { jsonError, jsonOk } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { membership, WORKSPACE_ID_RE } from '@/lib/workspaces';
/**
 * For the agent's render job: the channel's brand kit as the media server takes it, with file references filled in.
 * The channel id comes from the turn's auth, and the workspace has to be one the caller belongs to. The references are
 * returned to the agent's job code only; they are never put into a tool result the model reads.
 */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const workspaceId = req.headers.get('x-poltergeist-workspace') ?? '';
  const id = new URL(req.url).searchParams.get('channel') ?? '';
  if (!WORKSPACE_ID_RE.test(workspaceId) || !(await membership(caller.userId, workspaceId))) return jsonError(403, 'FORBIDDEN', 'Not a member of that workspace.');
  if (!isChannelId(id) || !(await getChannel(workspaceId, id))) return jsonError(404, 'NOT_FOUND', 'Unknown channel.');
  return jsonOk({ brand: await mediaBrandFor(workspaceId, id), look: await explainerLookFor(workspaceId, id), voiceId: await narrationVoiceForChannel(workspaceId, id) });
}
