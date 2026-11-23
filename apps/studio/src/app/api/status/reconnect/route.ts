import * as z from 'zod/v4';
import { services } from '@/lib/services';
import { jsonError, jsonOk, route } from '@/lib/security/http';

const input = z.object({ id: z.string().min(1).max(40) });

export function POST(req: Request) {
  return route(req, async ({ body }) => {
    const p = input.safeParse(body);
    const router = services().router;
    if (!p.success || !router.status().some((s) => s.id === p.data.id)) return jsonError(400, 'INVALID_INPUT', 'Unknown server.');
    await router.reconnect(p.data.id);
    return jsonOk({ servers: router.status() });
  });
}
