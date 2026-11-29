import type { AppContext } from '../context.ts';
import { EMPTY_METRICS, PlatformFailure, num, type MetricSet } from './types.ts';

/** TikTok video ids are int64; JSON.parse would round them. Quote every long run of digits first. */
function parse(text: string): { data?: { videos?: Record<string, unknown>[] }; error?: { code?: string } } {
  try {
    const v = JSON.parse(text.replace(/([:[,]\s*)(-?\d{16,})(?=\s*[,\]}])/g, '$1"$2"')) as unknown;
    return v && typeof v === 'object' ? (v as never) : {};
  } catch {
    return {};
  }
}
const CODE_RE = /^[a-z0-9_]{1,64}$/;
/** A post id TikTok can look up. A publish id (`v_pub_…`) means TikTok had not made the post public when it was recorded. */
export const isTikTokVideoId = (id: string) => /^\d{8,25}$/.test(id);

/**
 * View, like, comment and share counts from the Display API (`POST /v2/video/query/`, scope `video.list`), up to 20 ids
 * per call. TikTok gives no watch time through this API, so those stay null.
 */
export async function fetchTikTokMetrics(ctx: AppContext, token: string, ids: string[], signal: AbortSignal): Promise<Map<string, MetricSet>> {
  const out = new Map<string, MetricSet>();
  const valid = ids.filter(isTikTokVideoId);
  for (let i = 0; i < valid.length; i += 20) {
    const res = await ctx.fetch(`${ctx.endpoints.tiktokApi}/v2/video/query/?fields=id,view_count,like_count,comment_count,share_count`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ filters: { video_ids: valid.slice(i, i + 20) } }),
      signal,
    });
    const j = parse(await res.text().catch(() => ''));
    const raw = j.error?.code;
    const code = raw && CODE_RE.test(raw) ? raw : `http_${res.status}`;
    if (!res.ok || (raw && raw !== 'ok')) {
      if (res.status === 401 || code === 'access_token_invalid' || code === 'scope_not_authorized' || code === 'scope_permission_missed') throw new PlatformFailure('auth', code);
      if (res.status === 429 || code === 'rate_limit_exceeded') throw new PlatformFailure('rate_limited', code, 60);
      throw new PlatformFailure('platform', code);
    }
    for (const v of j.data?.videos ?? []) {
      const id = typeof v.id === 'string' ? v.id : typeof v.id === 'number' ? String(v.id) : '';
      if (!id) continue;
      out.set(id, { ...EMPTY_METRICS, views: num(v.view_count), likes: num(v.like_count), replies: num(v.comment_count), shares: num(v.share_count) });
    }
  }
  return out;
}
