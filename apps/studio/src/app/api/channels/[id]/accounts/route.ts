import * as z from 'zod/v4';
import { getChannel, setChannelAccounts } from '@/lib/channels';
import { ACCOUNT_ID_RE, setupStatus } from '@/lib/connections-api';
import { callerFor } from '@/lib/hosted/mcp';
import { jsonError, jsonOk, route } from '@/lib/security/http';
const input = z.object({ accountIds: z.array(z.string().regex(ACCOUNT_ID_RE)).max(50) }).strict();
/** Owners choose which connected accounts a channel posts to (Req 29.1, 28.5). */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Pick accounts from the Connections page.');
      if (!(await getChannel(viewer.workspace.id, id))) return jsonError(404, 'NOT_FOUND', 'Unknown channel.');
      const setup = await setupStatus(callerFor(viewer));
      if (!setup.ok) return jsonError(setup.status, setup.code, setup.message);
      const known = new Map(setup.platforms.flatMap((pl) => pl.accounts.map((a) => [a.id, { platform: pl.platform, accountId: a.id, label: a.handle ?? a.id }] as const)));
      const unknown = p.data.accountIds.filter((a) => !known.has(a));
      if (unknown.length) return jsonError(404, 'NOT_FOUND', 'Some of those accounts are not connected in this workspace.');
      await setChannelAccounts(viewer.workspace.id, id, [...new Set(p.data.accountIds)].map((a) => known.get(a)!));
      return jsonOk({ channel: await getChannel(viewer.workspace.id, id) });
    },
    { role: 'owner' },
  );
}
