import * as z from 'zod/v4';
import { cardsFor } from '@/lib/agent/cards';
import { callerFor } from '@/lib/hosted/mcp';
import { outputDir } from '@/lib/paths';
import { jsonError, jsonOk, route } from '@/lib/security/http';

const input = z
  .object({
    tool: z.string().regex(/^[a-z_]{1,40}$/),
    input: z.unknown(),
    output: z.unknown(),
    knownHooks: z.array(z.object({ startS: z.number(), endS: z.number(), score: z.number() })).max(50).default([]),
  })
  .strict();

/**
 * The cards for one finished tool call (design 14.5). Built on the server with the same mapping the chat always used;
 * the séance table is read from the analytics server as the viewer, never taken from the request.
 */
export function POST(req: Request) {
  return route(
    req,
    async ({ body, viewer }) => {
      const p = input.safeParse(body);
      if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Invalid card request.');
      const cards = await cardsFor(p.data.tool, p.data.input, p.data.output, { router: callerFor(viewer), outputDir: outputDir(), knownHooks: () => p.data.knownHooks, signal: req.signal });
      return jsonOk({ cards });
    },
    { maxBytes: 600_000 },
  );
}
