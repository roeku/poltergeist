import { providerList, settingsInput } from '@/lib/agent/llm';
import { services } from '@/lib/services';
import { jsonError, jsonOk, route } from '@/lib/security/http';
import { isNamed } from '@/lib/errors';

const providers = providerList;

export function GET(req: Request) {
  return route(req, () => {
    try {
      return jsonOk({ view: services().llm.view(), providers: providers() });
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) return jsonOk({ view: null, providers: providers(), secretKeyMissing: true });
      throw e;
    }
  });
}

/** Save and verify. The key is accepted here and never sent back. */
export function PUT(req: Request) {
  return route(req, async ({ body }) => {
    const parsed = settingsInput.safeParse(body);
    if (!parsed.success) return jsonError(400, 'INVALID_INPUT', parsed.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '));
    try {
      const { view, verify } = await services().llm.saveAndVerify(parsed.data);
      return jsonOk({ view, verify });
    } catch (e) {
      if (isNamed(e, 'SecretKeyMissing')) return jsonError(409, 'SECRET_KEY_MISSING', e.message);
      throw e;
    }
  });
}

export function DELETE(req: Request) {
  return route(req, () => {
    services().llm.clear();
    return jsonOk({ ok: true });
  });
}
