import { setupStatus } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { callerFor } from '@/lib/hosted/mcp';

export function GET(req: Request) {
  return route(req, async ({ viewer }) => {
    const c = callerFor(viewer);
    const r = await setupStatus(c);
    return r.ok ? jsonOk({ demo: r.demo, platforms: r.platforms }) : jsonError(r.status, r.code, r.message);
  });
}
