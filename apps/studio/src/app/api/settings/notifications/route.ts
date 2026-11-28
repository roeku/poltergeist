import * as z from 'zod/v4';
import { NOTIFY_KINDS } from '@/lib/db/schema';
import { notifyPrefs, setNotify } from '@/lib/notifications';
import { jsonError, jsonOk, route } from '@/lib/security/http';

/** The signed-in user's own email notification choices. */
export function GET(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ prefs: await notifyPrefs(viewer.id) }));
}

const input = z.object({ kind: z.enum(NOTIFY_KINDS), enabled: z.boolean() }).strict();

export function PUT(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Send a kind and enabled.');
      await setNotify(viewer.id, p.data.kind, p.data.enabled);
      return jsonOk({ prefs: await notifyPrefs(viewer.id) });
    },
    // Everyone may change their own mail, including viewers.
    { role: 'viewer' },
  );
}
