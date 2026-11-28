import { callerFor } from '@/lib/hosted/mcp';
import { listAssets, syncLibrary } from '@/lib/library';
import { ASSET_KINDS, type AssetKind } from '@/lib/db/schema';
import { jsonOk, route } from '@/lib/security/http';

/** The workspace library: uploads, imports and renders. Reading it first brings it up to date with the server host. */
export function GET(req: Request) {
  return route(req, async ({ viewer }) => {
    const p = new URL(req.url).searchParams;
    const kind = p.get('kind') ?? '';
    const sync = await syncLibrary(callerFor(viewer), viewer.workspace.id, viewer.id);
    const assets = await listAssets(viewer.workspace.id, {
      q: p.get('q') ?? undefined,
      tag: p.get('tag') ?? undefined,
      kind: (ASSET_KINDS as readonly string[]).includes(kind) ? (kind as AssetKind) : undefined,
    });
    return jsonOk({ assets, canEdit: viewer.workspace.role !== 'viewer', serverHost: sync.ok ? 'up' : 'unreachable' });
  });
}
