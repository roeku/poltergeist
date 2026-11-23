import { LlmNotReady } from '@/lib/agent/llm';
import { contextWindowFor } from '@/lib/agent/providers';
import { isNamed } from '@/lib/errors';
import { jsonError } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';
import { llmFor } from '@/lib/services';

export const dynamic = 'force-dynamic';

/** The calling user's own model settings, for the agent's model resolver (Req 20.6). Never cached. */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  try {
    const c = await llmFor({ id: caller.userId, mode: caller.mode }).resolveConfig();
    return Response.json({ type: 'model', ...c, contextWindowTokens: contextWindowFor(c.provider) }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    if (e instanceof LlmNotReady || isNamed(e, 'LlmNotReady')) return jsonError(409, (e as LlmNotReady).code, (e as Error).message);
    if (isNamed(e, 'SecretKeyMissing')) return jsonError(503, 'SECRET_KEY_MISSING', 'The Studio cannot read saved keys.');
    throw e;
  }
}
