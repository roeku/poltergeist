import * as z from 'zod/v4';
import { setFormatChannels } from '@/lib/formats';
import { jsonError, jsonOk, route } from '@/lib/security/http';

const input = z.object({ channelIds: z.array(z.string().regex(/^ch_[0-9a-f]{20}$/)).max(100) }).strict();

/** Which channels use this format. Owners only. */
export function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'channelIds must be a list of channel ids.');
      const r = await setFormatChannels(viewer.workspace.id, (await ctx.params).id, p.data.channelIds);
      return r.ok ? jsonOk({ format: r.format }) : jsonError(404, 'NOT_FOUND', 'No such format.');
    },
    { role: 'owner' },
  );
}
