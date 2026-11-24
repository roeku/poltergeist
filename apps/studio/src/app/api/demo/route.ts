import { demoState } from '@/lib/demo';
import { jsonError, jsonOk, route } from '@/lib/security/http';

export function GET(req: Request) {
  return route(req, () => jsonOk(demoState(process.env)));
}

/** Demo mode is set on the server host for everyone; each platform keeps its own simulation switch on /connections. */
export function PUT(req: Request) {
  return route(req, () => jsonError(409, 'DEMO_SET_ON_HOST', 'Demo mode is set on the server host (POLTERGEIST_DEMO). Use the simulation switch per platform instead.'), { role: 'viewer' });
}
