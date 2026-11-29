import type { SpecResult } from './clip-specs.ts';
import { jsonError, jsonOk } from './security/http.ts';
/** A spec result as the Studio's routes answer it. */
export function specResponse(r: SpecResult): Response {
  if (r.ok) return jsonOk({ spec: r.spec, revisions: r.revisions });
  if (r.code === 'NOT_FOUND') return jsonError(404, 'NOT_FOUND', 'Unknown clip.');
  if (r.code === 'CONFLICT') return Response.json({ error: { code: 'CONFLICT', message: r.message, currentRev: r.currentRev } }, { status: 409, headers: { 'cache-control': 'no-store' } });
  return Response.json({ error: { code: 'INVALID_INPUT', message: r.message, problems: r.problems } }, { status: 400, headers: { 'cache-control': 'no-store' } });
}
