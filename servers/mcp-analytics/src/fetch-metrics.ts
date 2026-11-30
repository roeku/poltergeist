import { ToolError } from '@poltergeist/shared';
import { getVault, type AppContext } from './context.ts';
import { LIVE_METRICS, PlatformFailure, type MetricSet, type Platform } from './platforms/types.ts';
import { fetchXMetrics } from './platforms/x.ts';
import { fetchYouTubeMetrics } from './platforms/youtube.ts';
import { fetchTikTokMetrics, isTikTokVideoId } from './platforms/tiktok.ts';
import { insertSnapshot, latestSnapshot, metricsOf, type Snapshot } from './snapshots.ts';
import { connectionKey, listPosts, readConnections, withSocial, type SocialConnection, type SocialPost } from './social-reader.ts';
import { syntheticAgeHours, syntheticMetrics } from './synthetic.ts';
import { TOKEN_PURPOSE, tokenAad } from '@poltergeist/shared';

export const REUSE_MS = 5 * 60 * 1000;
const EXPIRY_MARGIN_MS = 30 * 1000;
const HOUR = 3600 * 1000;

export type PostSource = 'cached' | 'live' | 'synthetic' | 'stored' | 'none';

export interface PostReport {
  draft_id: string;
  platform: Platform;
  url: string;
  published_at: string;
  title: string | null;
  caption_excerpt: string;
  clip_id: string;
  age_hours: number | null;
  source: PostSource;
  synthetic: boolean;
  stale: boolean;
  snapshot_at: string | null;
  metrics: MetricSet;
  notes: string[];
}

export interface ErrorEntry {
  code: string;
  message: string;
  platform?: Platform;
  draft_id?: string;
  refresh_needed?: boolean;
  retry_after_s?: number | null;
  category?: string;
}

export interface MetricsReport {
  window_days: number;
  generated_at: string;
  synthetic: boolean;
  stale: boolean;
  latest_snapshot_at: string | null;
  message: string | null;
  posts: PostReport[];
  errors: ErrorEntry[];
}

export interface FetchInput {
  draft_ids?: string[];
  window_days: number;
  force_refresh: boolean;
  limit: number;
}

type TokenResult = { token: string } | { error: ErrorEntry };

function resolveToken(ctx: AppContext, platform: Platform, conn: SocialConnection | undefined): TokenResult {
  if (!conn || !conn.account_id || !conn.access_token_enc) {
    return { error: { code: 'AUTH_REQUIRED', platform, refresh_needed: false, message: `${platform} is not connected, so live metrics are unavailable. Showing stored data.` } };
  }
  if (conn.state === 'NEEDS_REAUTH') {
    return { error: { code: 'AUTH_REQUIRED', platform, refresh_needed: false, message: `${platform} needs to be reconnected. Showing stored data.` } };
  }
  if (conn.expires_at !== null && conn.expires_at - ctx.now() <= EXPIRY_MARGIN_MS) {
    return { error: { code: 'AUTH_REQUIRED', platform, refresh_needed: true, message: `The ${platform} access token expired. Ask the Studio to refresh it, then retry.` } };
  }
  try {
    return { token: getVault(ctx).decrypt(conn.access_token_enc, TOKEN_PURPOSE, tokenAad(platform, conn.account_id)) };
  } catch (e) {
    const reason = e instanceof ToolError ? e.message : `Stored ${platform} credentials cannot be read. Reconnect the account.`;
    return { error: { code: 'AUTH_REQUIRED', platform, refresh_needed: false, message: reason } };
  }
}

const iso = (ms: number) => new Date(ms).toISOString();

function report(p: SocialPost, snap: Snapshot | undefined, source: PostSource, extra: { stale?: boolean; notes?: string[] } = {}): PostReport {
  return {
    draft_id: p.draft_id,
    platform: p.platform,
    url: p.url,
    published_at: iso(p.published_at),
    title: p.title,
    caption_excerpt: [...p.caption].slice(0, 120).join(''),
    clip_id: p.clip_id,
    age_hours: snap ? snap.age_hours : null,
    source,
    synthetic: snap ? snap.synthetic : false,
    stale: extra.stale ?? false,
    snapshot_at: snap ? iso(snap.taken_at) : null,
    metrics: metricsOf(snap),
    notes: extra.notes ?? [],
  };
}

export async function fetchMetrics(ctx: AppContext, input: FetchInput, signal: AbortSignal): Promise<MetricsReport> {
  const now = ctx.now();
  const { posts, conns } = withSocial(ctx, (s) =>
    s
      ? {
          posts: listPosts(s, { draftIds: input.draft_ids, sinceMs: now - input.window_days * 24 * HOUR, limit: input.limit }),
          conns: readConnections(s),
        }
      : { posts: [] as SocialPost[], conns: new Map<string, SocialConnection>() },
  );

  const errors: ErrorEntry[] = [];
  for (const id of input.draft_ids ?? []) {
    if (!posts.some((p) => p.draft_id === id)) errors.push({ code: 'NOT_FOUND', draft_id: id, message: `No published post for draft ${id}. Only published drafts have metrics.` });
  }

  const reports = new Map<string, PostReport>();
  // Live fetches are grouped per account: each account's posts are read with that account's token.
  const live = new Map<string, { platform: Platform; accountId: string | null; posts: SocialPost[] }>();

  for (const p of posts) {
    const latest = latestSnapshot(ctx.db, p.draft_id);
    const simulated = ctx.demo || p.dry_run;
    if (latest && !input.force_refresh && now - latest.taken_at < REUSE_MS) {
      reports.set(p.draft_id, report(p, latest, 'cached'));
    } else if (simulated) {
      const age = syntheticAgeHours(p.draft_id, (now - p.published_at) / HOUR, ctx.synthScale);
      const snap = insertSnapshot(ctx.db, {
        draft_id: p.draft_id, platform: p.platform, taken_at: now, age_hours: age,
        metrics: syntheticMetrics(p.draft_id, p.platform, age), synthetic: true, source: 'synthetic',
      });
      reports.set(p.draft_id, report(p, snap, 'synthetic', { notes: ['synthetic: simulated numbers, not real audience data'] }));
    } else if (!LIVE_METRICS.has(p.platform)) {
      reports.set(p.draft_id, report(p, latest, latest ? 'stored' : 'none', { notes: [`live ${p.platform} metrics are not available yet`] }));
    } else {
      reports.set(p.draft_id, report(p, latest, latest ? 'stored' : 'none'));
      const key = connectionKey(p.platform, p.account_id);
      const g = live.get(key) ?? { platform: p.platform, accountId: p.account_id, posts: [] };
      g.posts.push(p);
      live.set(key, g);
    }
  }

  const markStale = (group: SocialPost[]) => {
    for (const p of group) {
      const r = reports.get(p.draft_id)!;
      r.stale = true;
      r.notes.push('live refresh failed; showing the last stored snapshot');
    }
  };

  for (const [key, { platform, posts: group }] of live) {
    const auth = resolveToken(ctx, platform, conns.get(key));
    if ('error' in auth) {
      errors.push(auth.error);
      markStale(group);
      continue;
    }
    try {
      let results: Map<string, MetricSet>;
      let notes = new Map<string, string[]>();
      let source: string;
      if (platform === 'x') {
        results = await fetchXMetrics(ctx, auth.token, group.map((p) => p.platform_post_id), signal);
        source = 'x_api';
      } else if (platform === 'tiktok') {
        results = await fetchTikTokMetrics(ctx, auth.token, group.map((p) => p.platform_post_id), signal);
        // A post recorded before TikTok made it public carries its publish id, which the Display API cannot look up.
        for (const p of group) if (!isTikTokVideoId(p.platform_post_id)) notes.set(p.platform_post_id, ['tiktok_post_id_unknown: the post was still processing when it was recorded']);
        source = 'tiktok_display';
      } else {
        const yt = await fetchYouTubeMetrics(ctx, auth.token, group.map((p) => ({ id: p.platform_post_id, publishedAt: p.published_at })), signal);
        results = yt.metrics;
        notes = yt.notes;
        source = 'youtube_data';
      }
      for (const p of group) {
        const m = results.get(p.platform_post_id);
        if (!m) {
          markStale([p]);
          reports.get(p.draft_id)!.notes.push('not_found_on_platform', ...(notes.get(p.platform_post_id) ?? []));
          continue;
        }
        const snap = insertSnapshot(ctx.db, {
          draft_id: p.draft_id, platform, taken_at: now, age_hours: Math.max(0, (now - p.published_at) / HOUR),
          metrics: m, synthetic: false, source,
        });
        reports.set(p.draft_id, report(p, snap, 'live', { notes: notes.get(p.platform_post_id) ?? [] }));
      }
    } catch (e) {
      if (!(e instanceof PlatformFailure)) throw e;
      if (e.kind === 'rate_limited') errors.push({ code: 'RATE_LIMITED', platform, retry_after_s: e.retryAfterS ?? null, message: `${platform} rate limit reached. Showing stored snapshots.` });
      else if (e.kind === 'auth') errors.push({ code: 'AUTH_REQUIRED', platform, refresh_needed: !e.category.startsWith('scope'), message: e.category.startsWith('scope') ? `${platform} did not grant permission to read video stats. Reconnect the account from the connections card (type /connections in a séance) to allow it.` : `${platform} rejected the access token. Ask the Studio to refresh it, then retry.` });
      else errors.push({ code: 'PLATFORM_ERROR', platform, category: e.category, message: `${platform} metrics request failed (${e.category}). Showing stored snapshots.` });
      markStale(group);
    }
  }

  const list = posts.map((p) => reports.get(p.draft_id)!);
  const snapTimes = list.map((r) => (r.snapshot_at ? Date.parse(r.snapshot_at) : 0));
  const latestAt = snapTimes.length ? Math.max(...snapTimes) : 0;
  return {
    window_days: input.window_days,
    generated_at: iso(now),
    synthetic: list.some((r) => r.synthetic),
    stale: list.some((r) => r.stale),
    latest_snapshot_at: latestAt > 0 ? iso(latestAt) : null,
    message: list.length === 0 ? (input.draft_ids?.length ? 'None of the named drafts have been published.' : `No posts were published in the last ${input.window_days} days.`) : null,
    posts: list,
    errors,
  };
}
