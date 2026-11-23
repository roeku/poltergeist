import type { AppContext } from './context.ts';
import type { MetricSet, Platform } from './platforms/types.ts';
import { latestSnapshot, metricsOf, type Snapshot } from './snapshots.ts';
import { listPosts, withSocial, type SocialPost } from './social-reader.ts';

export const RANK_METRICS = ['views', 'likes', 'replies', 'shares', 'avg_view_duration_s', 'avg_view_pct', 'engagement_rate'] as const;
export type RankMetric = (typeof RANK_METRICS)[number];
const COUNT_METRICS: RankMetric[] = ['views', 'likes', 'replies', 'shares'];
const HOUR = 3600 * 1000;
export const MIN_SAMPLE = 3;

export interface ClipInfo {
  duration_s: number | null;
  hook: Record<string, unknown>;
  signals: Record<string, unknown>;
}

export interface CompareRow {
  rank: number;
  draft_id: string;
  platform: Platform;
  title: string | null;
  caption_excerpt: string;
  clip_id: string;
  published_at: string;
  age_hours: number;
  value: number;
  per_hour: number | null;
  metrics: MetricSet;
  engagement_rate: number | null;
  synthetic: boolean;
  clip: ClipInfo | null;
}

export interface Comparison {
  window_days: number;
  rank_by: RankMetric;
  normalized: boolean;
  sample_size: number;
  small_sample: boolean;
  synthetic: boolean;
  message: string | null;
  rows: CompareRow[];
  unranked: { draft_id: string; reason: string }[];
}

export function engagementRate(m: MetricSet): number | null {
  if (m.views === null || m.views <= 0) return null;
  if (m.likes === null && m.replies === null && m.shares === null) return null;
  return ((m.likes ?? 0) + (m.replies ?? 0) + (m.shares ?? 0)) / m.views;
}

const valueOf = (m: MetricSet, k: RankMetric): number | null => (k === 'engagement_rate' ? engagementRate(m) : m[k]);

function clipInfo(ctx: AppContext, clipId: string): ClipInfo | null {
  const r = ctx.db.prepare('SELECT hook_json, signals_json, duration_s FROM clip_features WHERE clip_id=?').get(clipId) as
    | { hook_json: string; signals_json: string; duration_s: number | null }
    | undefined;
  return r ? { duration_s: r.duration_s, hook: JSON.parse(r.hook_json), signals: JSON.parse(r.signals_json) } : null;
}

/** Ranks the latest stored snapshot of each post. Makes no platform calls. */
export function comparePosts(ctx: AppContext, input: { window_days: number; rank_by: RankMetric; normalize_by_hours: boolean; limit: number }): Comparison {
  const now = ctx.now();
  const posts: SocialPost[] = withSocial(ctx, (s) => (s ? listPosts(s, { sinceMs: now - input.window_days * 24 * HOUR, limit: input.limit }) : []));
  const normalized = input.normalize_by_hours && COUNT_METRICS.includes(input.rank_by);

  const scored: { p: SocialPost; snap: Snapshot; value: number; per_hour: number | null }[] = [];
  const unranked: Comparison['unranked'] = [];
  for (const p of posts) {
    const snap = latestSnapshot(ctx.db, p.draft_id);
    if (!snap) {
      unranked.push({ draft_id: p.draft_id, reason: 'no snapshot yet; run fetch_metrics first' });
      continue;
    }
    const v = valueOf(metricsOf(snap), input.rank_by);
    if (v === null) {
      unranked.push({ draft_id: p.draft_id, reason: `${input.rank_by} is not available for this post` });
      continue;
    }
    scored.push({ p, snap, value: v, per_hour: COUNT_METRICS.includes(input.rank_by) ? v / Math.max(snap.age_hours, 1) : null });
  }
  const key = (x: (typeof scored)[number]) => (normalized ? (x.per_hour ?? x.value) : x.value);
  scored.sort((a, b) => key(b) - key(a) || a.p.draft_id.localeCompare(b.p.draft_id));

  const rows: CompareRow[] = scored.map((x, i) => {
    const m = metricsOf(x.snap);
    return {
      rank: i + 1,
      draft_id: x.p.draft_id,
      platform: x.p.platform,
      title: x.p.title,
      caption_excerpt: [...x.p.caption].slice(0, 120).join(''),
      clip_id: x.p.clip_id,
      published_at: new Date(x.p.published_at).toISOString(),
      age_hours: x.snap.age_hours,
      value: x.value,
      per_hour: x.per_hour,
      metrics: m,
      engagement_rate: engagementRate(m),
      synthetic: x.snap.synthetic,
      clip: clipInfo(ctx, x.p.clip_id),
    };
  });

  const small = rows.length < MIN_SAMPLE;
  return {
    window_days: input.window_days,
    rank_by: input.rank_by,
    normalized,
    sample_size: rows.length,
    small_sample: small,
    synthetic: rows.some((r) => r.synthetic),
    message:
      posts.length === 0
        ? `No posts were published in the last ${input.window_days} days.`
        : small
          ? `Only ${rows.length} post(s) have ${input.rank_by} data. That is too few for ranking-based conclusions (need at least ${MIN_SAMPLE}).`
          : input.normalize_by_hours && !normalized
            ? `${input.rank_by} is a ratio or average, so it is not divided by hours since publication.`
            : null,
    rows,
    unranked,
  };
}
