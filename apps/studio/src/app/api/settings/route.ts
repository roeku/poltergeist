import { providerList, settingsInput } from '@/lib/agent/llm';
import { llmFor } from '@/lib/services';
import { authConfigured } from '@/lib/auth';
import { checkPublicUrl } from '@/lib/security/public-url';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { isNamed } from '@/lib/errors';

const providers = providerList;

export function GET(req: Request) {
  return route(req, async ({ viewer }) => {
    try {
      return jsonOk({ view: await llmFor(viewer).view(), providers: providers() });
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) return jsonOk({ view: null, providers: providers(), secretKeyMissing: true });
      throw e;
    }
  });
}

/** Save and verify. The key is accepted here and never sent back. */
export function PUT(req: Request) {
  return route(req, async ({ body, viewer }) => {
    const parsed = settingsInput.safeParse(body);
    if (!parsed.success) return jsonError(400, 'INVALID_INPUT', parsed.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '));
    if (authConfigured() && parsed.data.baseURL) {
      const c = await checkPublicUrl(parsed.data.baseURL);
      if (!c.ok) return jsonError(400, 'INVALID_INPUT', `baseURL: ${c.reason}`);
    }
    try {
      const { view, verify } = await llmFor(viewer).saveAndVerify(parsed.data);
      return jsonOk({ view, verify });
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) return jsonError(409, 'SECRET_KEY_MISSING', e.message);
      throw e;
    }
  }, { role: 'viewer' });
}

export function DELETE(req: Request) {
  return route(req, async ({ viewer }) => {
    await llmFor(viewer).clear();
    return jsonOk({ ok: true });
  }, { role: 'viewer' });
}
