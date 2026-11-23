import { recordInput, recordJob } from '@/lib/jobs/store';
import { jsonError } from '@/lib/security/http';
import { requireInternal } from '@/lib/security/internal';

/** The agent records each job it starts, so the Studio can show it and accept its callbacks. */
export async function POST(req: Request): Promise<Response> {
  const caller = requireInternal(req);
  if (caller instanceof Response) return caller;
  const parsed = recordInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError(400, 'INVALID_INPUT', 'Invalid job record.');
  await recordJob(caller.userId, parsed.data);
  return new Response(null, { status: 204 });
}
