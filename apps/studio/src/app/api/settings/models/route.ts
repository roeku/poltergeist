import * as z from 'zod/v4';
import { PROVIDERS } from '@/lib/agent/llm';
import { services } from '@/lib/services';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { isNamed } from '@/lib/errors';

const input = z.object({ provider: z.enum(PROVIDERS), baseURL: z.string().trim().max(500).optional(), apiKey: z.string().trim().min(1).max(500).optional() });

export function POST(req: Request) {
  return route(req, async ({ body }) => {
    const p = input.safeParse(body);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Choose a provider.');
    try {
      return jsonOk(await services().llm.listModels(p.data.provider, p.data.baseURL, p.data.apiKey));
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) return jsonError(409, 'SECRET_KEY_MISSING', e.message);
      throw e;
    }
  });
}
