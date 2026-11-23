import { applyCallback, callbackBody } from '@/lib/jobs/store';
import { JOB_ID_RE, verifyJobSignature } from '@/lib/jobs/sign';
import { jsonError } from '@/lib/security/http';

const MAX_BYTES = 256_000;

/**
 * Signed job updates from the server host (Req 26.4). The signature is checked before the body is parsed, and an
 * unsigned or wrongly signed request changes nothing. The agent does not depend on these: it polls the job itself.
 */
export async function POST(req: Request): Promise<Response> {
  const key = process.env.POLTERGEIST_CALLBACK_KEY ?? '';
  if (key.length < 32) return jsonError(503, 'NOT_CONFIGURED', 'Job callbacks are not configured.');
  const jobId = req.headers.get('x-poltergeist-job') ?? '';
  const signature = req.headers.get('x-poltergeist-signature') ?? '';
  if (!JOB_ID_RE.test(jobId) || !signature) return jsonError(401, 'UNAUTHENTICATED', 'Unsigned.');
  const raw = await req.text();
  if (raw.length > MAX_BYTES) return jsonError(413, 'TOO_LARGE', 'Too large.');
  if (!verifyJobSignature(key, jobId, raw, signature)) return jsonError(401, 'UNAUTHENTICATED', 'Bad signature.');
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonError(400, 'BAD_REQUEST', 'Not JSON.');
  }
  const parsed = callbackBody.safeParse(body);
  if (!parsed.success || parsed.data.job_id !== jobId) return jsonError(400, 'INVALID_INPUT', 'Invalid job update.');
  const known = await applyCallback(parsed.data);
  return new Response(null, { status: known ? 204 : 404 });
}
