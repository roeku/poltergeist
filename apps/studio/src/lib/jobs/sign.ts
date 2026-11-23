/**
 * Job callback signatures, the same scheme as servers/mcp-media/src/mcp_media/jobs.py (design 14.6):
 * per-job key = HMAC-SHA256(POLTERGEIST_CALLBACK_KEY, "poltergeist-job:" + job_id), signature = "sha256=" + hex HMAC of the body.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const JOB_ID_RE = /^job_[0-9a-f]{16}$/;

export function jobKey(callbackKey: string, jobId: string): Buffer {
  return createHmac('sha256', callbackKey).update(`poltergeist-job:${jobId}`).digest();
}

export function signJobBody(callbackKey: string, jobId: string, body: string | Buffer): string {
  return 'sha256=' + createHmac('sha256', jobKey(callbackKey, jobId)).update(body).digest('hex');
}

export function verifyJobSignature(callbackKey: string, jobId: string, body: string | Buffer, given: string): boolean {
  const expected = Buffer.from(signJobBody(callbackKey, jobId, body));
  const got = Buffer.from(given);
  return expected.length === got.length && timingSafeEqual(expected, got);
}
