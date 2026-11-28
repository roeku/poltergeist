import { callerFor } from '@/lib/hosted/mcp';
import { reviewQueue } from '@/lib/review';
import { jsonError, jsonOk, route } from '@/lib/security/http';

/** Drafts waiting for approval in this workspace. Read-only. */
export function GET(req: Request) {
  return route(req, async ({ viewer }) => {
    const r = await reviewQueue(callerFor(viewer), viewer.workspace.id);
    return r.ok ? jsonOk({ items: r.items, truncated: r.truncated, canApprove: viewer.workspace.role === 'publisher' || viewer.workspace.role === 'owner' }) : jsonError(r.code === 'SERVER_UNAVAILABLE' ? 503 : 502, r.code, r.message);
  });
}
