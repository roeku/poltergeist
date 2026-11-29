export type Platform = 'x' | 'youtube' | 'tiktok' | 'instagram' | 'facebook';
/** Platforms whose live metrics this server can read. Instagram and Facebook posts get stored or simulated numbers only, for now. */
export const LIVE_METRICS: ReadonlySet<Platform> = new Set(['x', 'youtube', 'tiktok']);

/** Every value is null when the platform does not provide it. Zero is a real zero. */
export interface MetricSet {
  views: number | null;
  likes: number | null;
  replies: number | null;
  shares: number | null;
  avg_view_duration_s: number | null;
  avg_view_pct: number | null;
}

export const EMPTY_METRICS: MetricSet = { views: null, likes: null, replies: null, shares: null, avg_view_duration_s: null, avg_view_pct: null };

export type FailureKind = 'rate_limited' | 'auth' | 'platform';

export class PlatformFailure extends Error {
  readonly kind: FailureKind;
  readonly category: string;
  readonly retryAfterS?: number;
  constructor(kind: FailureKind, category: string, retryAfterS?: number) {
    super(`${kind}: ${category}`);
    this.name = 'PlatformFailure';
    this.kind = kind;
    this.category = category;
    this.retryAfterS = retryAfterS;
  }
}

export function failureFromStatus(res: Response, nowMs: number): PlatformFailure {
  if (res.status === 401) return new PlatformFailure('auth', 'unauthorized');
  if (res.status === 429) {
    const ra = Number(res.headers.get('retry-after'));
    const reset = Number(res.headers.get('x-rate-limit-reset'));
    const s = ra > 0 ? ra : reset > 0 ? Math.max(1, Math.ceil(reset - nowMs / 1000)) : undefined;
    return new PlatformFailure('rate_limited', 'rate_limit', s);
  }
  if (res.status === 402) return new PlatformFailure('platform', 'credits_exhausted');
  if (res.status === 403) return new PlatformFailure('platform', 'forbidden');
  return new PlatformFailure('platform', `http_${res.status}`);
}

export const num = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
};
