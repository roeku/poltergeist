import * as z from 'zod/v4';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { workspaceCookieHeader } from '@/lib/workspace-cookie';
import { createWorkspace, listWorkspaces } from '@/lib/workspaces';
const createInput = z.object({ name: z.string().trim().min(1).max(60) }).strict();
/** The workspaces the signed-in user belongs to, and the current one. */
export function GET(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ current: viewer.workspace, workspaces: await listWorkspaces(viewer.id) }));
}
/** Any signed-in user may start a team workspace; they become its owner and switch to it. */
export function POST(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      if (viewer.mode === 'local') return jsonError(409, 'LOCAL_MODE', 'Team workspaces need sign-in. Local development has one personal workspace.');
      const p = createInput.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Give the workspace a name of 1 to 60 characters.');
      const ws = await createWorkspace(p.data.name, viewer.id);
      const res = jsonOk({ workspace: ws }, 201);
      res.headers.append('set-cookie', workspaceCookieHeader(ws.id));
      return res;
    },
    { role: 'viewer' },
  );
}
