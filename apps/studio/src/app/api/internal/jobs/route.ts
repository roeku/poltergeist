import { recordInput, recordJob } from '@/lib/jobs/store';
import { jsonError } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { membership, roleAtLeast, WORKSPACE_ID_RE } from '@/lib/workspaces';

/** The agent records each job it starts, so the Studio can show it and accept its callbacks. */
export async function POST(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const parsed = recordInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, 'INVALID_INPUT', 'Invalid job record.');
  // The job belongs to the workspace the agent ran in; the user must still be an editor there (Req 28.4).
  const workspaceId = req.headers.get('x-poltergeist-workspace') ?? caller.userId;
  const m = WORKSPACE_ID_RE.test(workspaceId) ? await membership(caller.userId, workspaceId) : null;
  if (!m || !roleAtLeast(m.role, 'editor')) return jsonError(403, 'FORBIDDEN', 'Not a member of that workspace.');
  await recordJob(workspaceId, parsed.data, caller.userId);
  return new Response(null, { status: 204 });
}
