import { serverStatuses } from '@/lib/hosted/status';
import { jsonOk, route } from '@/lib/security/http';

/** The hosted servers are separate services, so there is nothing to restart from here; this refreshes their status. */
export function POST(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ servers: await serverStatuses(viewer.workspace.id) }), { role: 'viewer' });
}
