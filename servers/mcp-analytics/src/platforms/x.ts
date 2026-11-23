import type { AppContext } from '../context.ts';
import { EMPTY_METRICS, failureFromStatus, num, type MetricSet } from './types.ts';

interface XTweet {
  id: string;
  public_metrics?: Record<string, unknown>;
  attachments?: { media_keys?: string[] };
}
interface XMedia {
  media_key: string;
  public_metrics?: { view_count?: unknown };
}

/** Public metrics for up to 100 posts per call. X provides no average view duration, so those stay null. */
export async function fetchXMetrics(ctx: AppContext, token: string, ids: string[], signal: AbortSignal): Promise<Map<string, MetricSet>> {
  const out = new Map<string, MetricSet>();
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const q = new URLSearchParams({
      ids: batch.join(','),
      'tweet.fields': 'public_metrics',
      expansions: 'attachments.media_keys',
      'media.fields': 'public_metrics',
    });
    const res = await ctx.fetch(`${ctx.endpoints.xApi}/2/tweets?${q}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal });
    if (!res.ok) throw failureFromStatus(res, ctx.now());
    const body = (await res.json()) as { data?: XTweet[]; includes?: { media?: XMedia[] } };
    const media = new Map((body.includes?.media ?? []).map((m) => [m.media_key, m]));
    for (const t of body.data ?? []) {
      const pm = t.public_metrics ?? {};
      const videoViews = (t.attachments?.media_keys ?? []).map((k) => num(media.get(k)?.public_metrics?.view_count)).find((v) => v !== null) ?? null;
      const retweets = num(pm.retweet_count);
      const quotes = num(pm.quote_count);
      out.set(t.id, {
        ...EMPTY_METRICS,
        views: videoViews ?? num(pm.impression_count),
        likes: num(pm.like_count),
        replies: num(pm.reply_count),
        shares: retweets === null && quotes === null ? null : (retweets ?? 0) + (quotes ?? 0),
      });
    }
  }
  return out;
}
