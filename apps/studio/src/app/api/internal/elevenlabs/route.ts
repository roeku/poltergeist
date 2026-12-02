import { elevenLabsFor } from '@/lib/services';
import { jsonError } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';

export const dynamic = 'force-dynamic';

/** The calling user's own ElevenLabs API key, for the agent's narration workflow step (design 14.17). Never cached,
 * never given to the model: only `job-steps.ts`'s `prepareNarrationStep` calls this, inside the agent process. */
export async function GET(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const apiKey = await elevenLabsFor({ id: caller.userId }).resolveKey();
  if (!apiKey) return jsonError(409, 'NOT_CONFIGURED', 'No ElevenLabs API key is saved yet.');
  return Response.json({ type: 'elevenlabs_key', apiKey }, { headers: { 'cache-control': 'no-store' } });
}
