import { listPending } from '@/lib/invitations';
import { jsonOk, route } from '@/lib/security/http';
import { listMembers, roleAtLeast } from '@/lib/workspaces';
/** Members of the current workspace; owners also see pending invitations. */
export function GET(req: Request) {
  return route(req, async ({ viewer }) =>
    jsonOk({
      workspace: viewer.workspace,
      me: viewer.id,
      members: await listMembers(viewer.workspace.id),
      invitations: roleAtLeast(viewer.workspace.role, 'owner') ? await listPending(viewer.workspace.id) : [],
    }),
  );
}
