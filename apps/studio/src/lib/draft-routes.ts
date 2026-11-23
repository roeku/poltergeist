import { jsonError, jsonOk, route } from './security/http.ts';
import type { ApiResult } from './drafts-api.ts';
import { RateLimiter } from './security/rate-limit.ts';

const DRAFT_ID = /^d_[0-9a-f]{10}$/;
export const approvalLimiter = new RateLimiter(10, 60_000);
export const validDraftId = (id: string) => DRAFT_ID.test(id);
export function reply<T>(r: ApiResult<T>, key: string): Response {
  return r.ok ? jsonOk({ [key]: r.value }) : jsonError(r.status, r.code, r.message);
}
export { route, jsonError };
