import type { AppContext } from '../context.ts';
import { EMPTY_METRICS, PlatformFailure, failureFromStatus, num, type MetricSet } from './types.ts';

const ANALYTICS_DELAY_MS = 72 * 3600 * 1000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export interface YouTubeTarget {
  id: string;
  publishedAt: number;
}

/**
 * Fast path: Data API statistics (views, likes, comments).
 * Slow path: Analytics API (shares, average view duration and percentage), which lags 48 to 72 hours, so it is skipped for new posts.
 * Missing analytics leave those fields null and add a note. They are never filled with zero.
 */
export async function fetchYouTubeMetrics(
  ctx: AppContext,
  token: string,
  targets: YouTubeTarget[],
  signal: AbortSignal,
): Promise<{ metrics: Map<string, MetricSet>; notes: Map<string, string[]> }> {
  const metrics = new Map<string, MetricSet>();
  const notes = new Map<string, string[]>();
  const headers = { authorization: `Bearer ${token}`, accept: 'application/json' };

  for (let i = 0; i < targets.length; i += 50) {
    const batch = targets.slice(i, i + 50);
    const res = await ctx.fetch(`${ctx.endpoints.googleApi}/youtube/v3/videos?part=statistics&id=${encodeURIComponent(batch.map((t) => t.id).join(','))}`, { headers, signal });
    if (!res.ok) throw failureFromStatus(res, ctx.now());
    const body = (await res.json()) as { items?: { id: string; statistics?: Record<string, unknown> }[] };
    for (const it of body.items ?? []) {
      const s = it.statistics ?? {};
      metrics.set(it.id, { ...EMPTY_METRICS, views: num(s.viewCount), likes: num(s.likeCount), replies: num(s.commentCount) });
    }
  }

  for (const t of targets) {
    const m = metrics.get(t.id);
    if (!m) continue;
    const add = (n: string) => notes.set(t.id, [...(notes.get(t.id) ?? []), n]);
    if (ctx.now() - t.publishedAt < ANALYTICS_DELAY_MS) {
      add('analytics_pending');
      continue;
    }
    const q = new URLSearchParams({
      ids: 'channel==MINE',
      startDate: day(t.publishedAt),
      endDate: day(ctx.now()),
      metrics: 'shares,averageViewDuration,averageViewPercentage',
      filters: `video==${t.id}`,
    });
    try {
      const res = await ctx.fetch(`${ctx.endpoints.youtubeAnalytics}/v2/reports?${q}`, { headers, signal });
      if (res.status === 429) throw failureFromStatus(res, ctx.now());
      if (!res.ok) {
        add('analytics_unavailable');
        continue;
      }
      const b = (await res.json()) as { columnHeaders?: { name: string }[]; rows?: unknown[][] };
      const row = b.rows?.[0];
      if (!row) {
        add('analytics_pending');
        continue;
      }
      const col = (n: string) => num(row[(b.columnHeaders ?? []).findIndex((h) => h.name === n)]);
      m.shares = col('shares');
      m.avg_view_duration_s = col('averageViewDuration');
      m.avg_view_pct = col('averageViewPercentage');
    } catch (e) {
      if (e instanceof PlatformFailure && e.kind === 'rate_limited') {
        add('analytics_rate_limited'); // keep the fast-path numbers we already have
        continue;
      }
      throw e;
    }
  }
  return { metrics, notes };
}
