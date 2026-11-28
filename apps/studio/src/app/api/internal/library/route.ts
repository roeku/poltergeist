import { callerFor } from '@/lib/hosted/mcp';
import { ASSET_KINDS, type AssetKind } from '@/lib/db/schema';
import { listAssets, syncLibrary } from '@/lib/library';
import { jsonError, jsonOk } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { membership, WORKSPACE_ID_RE } from '@/lib/workspaces';

/** For the agent's search_library tool: the library of the turn's workspace, which the caller must belong to. */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const workspaceId = req.headers.get('x-poltergeist-workspace') ?? '';
  if (!WORKSPACE_ID_RE.test(workspaceId) || !(await membership(caller.userId, workspaceId))) return jsonError(403, 'FORBIDDEN', 'Not a member of that workspace.');
  const p = new URL(req.url).searchParams;
  const kind = p.get('kind') ?? '';
  await syncLibrary(callerFor(workspaceId), workspaceId, caller.userId);
  const assets = await listAssets(workspaceId, {
    q: p.get('q') ?? undefined,
    tag: p.get('tag') ?? undefined,
    kind: (ASSET_KINDS as readonly string[]).includes(kind) ? (kind as AssetKind) : undefined,
    limit: Math.min(Number(p.get('limit')) || 20, 50),
  });
  return jsonOk({ assets });
}
