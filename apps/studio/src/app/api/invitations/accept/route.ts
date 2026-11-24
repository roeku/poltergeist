import * as z from 'zod/v4';
import { acceptInvitation } from '@/lib/invitations';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { workspaceCookieHeader } from '@/lib/workspace-cookie';
const input = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) }).strict();
const status = { NOT_FOUND: 404, EXPIRED: 410, USED: 409, WRONG_EMAIL: 403 } as const;
/** The signed-in user accepts an invitation sent to their email, and switches to that workspace. */
export function POST(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'This invitation link is not valid.');
      const r = await acceptInvitation(p.data.token, viewer);
      if (!r.ok) return jsonError(status[r.code], r.code, r.message);
      const res = jsonOk({ workspaceId: r.workspaceId });
      res.headers.append('set-cookie', workspaceCookieHeader(r.workspaceId));
      return res;
    },
    { role: 'viewer' },
  );
}
