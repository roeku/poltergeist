import { setupStatus } from '@/lib/connections-api';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { services } from '@/lib/services';

export function GET(req: Request) {
  return route(req, async () => {
    const s = services();
    await s.ready;
    const r = await setupStatus(s.router);
    return r.ok ? jsonOk({ demo: r.demo, platforms: r.platforms }) : jsonError(r.status, r.code, r.message);
  });
}
