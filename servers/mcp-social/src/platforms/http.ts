import { PublishFailure } from './types.ts';

/** Maps a failed platform response to a PublishFailure. Only short categories leave this function, never bodies. */
export async function failureFromResponse(res: Response, now: number): Promise<PublishFailure> {
  let body = '';
  try {
    body = (await res.text()).slice(0, 2000).toLowerCase();
  } catch {
    // ignore
  }
  if (res.status === 401) return new PublishFailure('auth', 'unauthorized', 'unauthorized');
  if (res.status === 429) {
    const reset = Number(res.headers.get('x-rate-limit-reset'));
    const retryAfter = Number(res.headers.get('retry-after'));
    const s = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : Number.isFinite(reset) && reset > 0 ? Math.max(1, Math.ceil(reset - now / 1000)) : undefined;
    return new PublishFailure('rate_limited', 'rate_limit', 'rate limited', s);
  }
  if (res.status === 402 || body.includes('credits')) return new PublishFailure('platform', 'credits_exhausted', 'credits exhausted');
  if (body.includes('quotaexceeded') || body.includes('uploadlimitexceeded')) return new PublishFailure('platform', 'quota', 'quota exceeded');
  if (body.includes('longer than')) return new PublishFailure('platform', 'forbidden_duration', 'video too long');
  if (body.includes('duplicate')) return new PublishFailure('platform', 'duplicate', 'duplicate content');
  if (res.status === 403) return new PublishFailure('platform', 'forbidden', 'forbidden');
  if (res.status === 400) return new PublishFailure('platform', 'invalid_request', 'invalid request');
  return new PublishFailure('platform', `http_${res.status}`, `http ${res.status}`);
}

export async function ensureOk(res: Response, now: number): Promise<Response> {
  if (!res.ok) throw await failureFromResponse(res, now);
  return res;
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (ms <= 0) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); }, { once: true });
  });
