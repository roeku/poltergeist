import * as z from 'zod/v4';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { workspaceCookieHeader } from '@/lib/workspace-cookie';
import { membership, WORKSPACE_ID_RE } from '@/lib/workspaces';
const input = z.object({ id: z.string().regex(WORKSPACE_ID_RE) }).strict();
/** Switches the browser to another workspace the user belongs to. */
export function PUT(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Unknown workspace.');
      const ws = await membership(viewer.id, p.data.id);
      if (!ws) return jsonError(404, 'NOT_FOUND', 'You are not a member of that workspace.');
      const res = jsonOk({ workspace: ws });
      res.headers.append('set-cookie', workspaceCookieHeader(ws.id));
      return res;
    },
    { role: 'viewer' },
  );
}
