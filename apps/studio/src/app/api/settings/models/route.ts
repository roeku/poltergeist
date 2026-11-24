import * as z from 'zod/v4';
import { PROVIDERS } from '@/lib/agent/llm';
import { llmFor } from '@/lib/services';
import { authConfigured } from '@/lib/auth';
import { checkPublicUrl } from '@/lib/security/public-url';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { isNamed } from '@/lib/errors';

const input = z.object({ provider: z.enum(PROVIDERS), baseURL: z.string().trim().max(500).optional(), apiKey: z.string().trim().min(1).max(500).optional() });

export function POST(req: Request) {
  return route(req, async ({ body, viewer }) => {
    const p = input.safeParse(body);
    if (!p.success) return jsonError(400, 'INVALID_INPUT', 'Choose a provider.');
    if (authConfigured() && p.data.baseURL) {
      const c = await checkPublicUrl(p.data.baseURL);
      if (!c.ok) return jsonError(400, 'INVALID_INPUT', `baseURL: ${c.reason}`);
    }
    try {
      return jsonOk(await llmFor(viewer).listModels(p.data.provider, p.data.baseURL, p.data.apiKey));
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) return jsonError(409, 'SECRET_KEY_MISSING', e.message);
      throw e;
    }
  }, { role: 'viewer' });
}
