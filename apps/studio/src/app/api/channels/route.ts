import { channelInput, createChannel, listChannels } from '@/lib/channels';
import { jsonError, jsonOk, route } from '@/lib/security/http';
/** The workspace's channels; owners add new ones (Req 28.5). */
export function GET(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ channels: await listChannels(viewer.workspace.id), canEdit: viewer.workspace.role === 'owner' }));
}
export function POST(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = channelInput.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', p.error.issues.map((i) => `${i.path.join('.') || 'channel'}: ${i.message}`).join('; '));
      const r = await createChannel(viewer.workspace.id, p.data, viewer.id);
      return r.ok ? jsonOk({ channel: r.channel }, 201) : jsonError(409, r.code, r.message);
    },
    { role: 'owner', maxBytes: 60_000 },
  );
}
