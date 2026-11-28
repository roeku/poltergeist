import { listFormats } from '@/lib/formats';
import { jsonError, jsonOk } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { membership, WORKSPACE_ID_RE } from '@/lib/workspaces';

/** For the agent's format skills: the formats of the turn's workspace, which the caller must belong to. */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const workspaceId = req.headers.get('x-poltergeist-workspace') ?? '';
  if (!WORKSPACE_ID_RE.test(workspaceId) || !(await membership(caller.userId, workspaceId))) return jsonError(403, 'FORBIDDEN', 'Not a member of that workspace.');
  const channelId = new URL(req.url).searchParams.get('channel') ?? '';
  const formats = await listFormats(workspaceId);
  return jsonOk({
    formats: formats.map((f) => ({ slug: f.slug, name: f.name, instructions: f.instructions, aspect: f.aspect, minLengthS: f.minLengthS, maxLengthS: f.maxLengthS, captions: f.captions, template: f.template, builtin: f.builtin, usedByChannel: Boolean(channelId) && f.channelIds.includes(channelId) })),
  });
}
