import * as z from 'zod/v4';
import { demoState, setDemo } from '@/lib/demo';
import { isNamed } from '@/lib/errors';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { services } from '@/lib/services';

export function GET(req: Request) {
  return route(req, () => jsonOk(demoState(services().settings, process.env)));
}

const input = z.object({ on: z.boolean() }).strict();
/** Turning demo mode off lets connected accounts post for real; each platform still has its own simulation switch. */
export function PUT(req: Request) {
  return route(req, async ({ body }) => {
    const p = input.safeParse(body);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Send { on: true | false }.');
    const s = services();
    try {
      await setDemo(s.settings, s.router, p.data.on);
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) return jsonError(409, 'SECRET_KEY_MISSING', 'Run npm run setup:env and restart the Studio first.');
      throw e;
    }
    s.demo = p.data.on;
    return jsonOk(demoState(s.settings, process.env));
  });
}
