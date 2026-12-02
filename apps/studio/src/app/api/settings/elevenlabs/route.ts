import * as z from 'zod/v4';
import { elevenLabsFor } from '@/lib/services';
import { jsonError, jsonOk, route } from '@/lib/security/http';

const input = z.object({ apiKey: z.string().trim().min(1).max(500) }).strict();

export function GET(req: Request) {
  return route(req, async ({ viewer }) => jsonOk({ view: await elevenLabsFor(viewer).view() }));
}

/** Saves the key. It is accepted here and never sent back (Req 16.8-style secret handling, same as the LLM key). */
export function PUT(req: Request) {
  return route(req, async ({ body, viewer }) => {
    const parsed = input.safeParse(body);
    if (!parsed.success) return jsonError(400, 'INVALID_INPUT', parsed.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '));
    return jsonOk({ view: await elevenLabsFor(viewer).save(parsed.data.apiKey) });
  }, { role: 'viewer' });
}

export function DELETE(req: Request) {
  return route(req, async ({ viewer }) => {
    await elevenLabsFor(viewer).clear();
    return jsonOk({ ok: true });
  }, { role: 'viewer' });
}
