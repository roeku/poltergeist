import { randomBytes } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { ToolError, defineTool } from '@poltergeist/shared';
import { RANK_METRICS, comparePosts } from './compare.ts';
import type { AppContext } from './context.ts';
import { fetchMetrics } from './fetch-metrics.ts';
import { metricsOf, timeseries } from './snapshots.ts';
import { listPosts, withSocial } from './social-reader.ts';

const platform = z.enum(['x', 'youtube', 'tiktok', 'instagram', 'facebook']);
const draftId = z.string().regex(/^d_[0-9a-f]{10}$/, 'must look like d_0123456789');
const windowDays = z.number().int().min(1).max(365).default(30);
const metricSet = z.object({
  views: z.number().nullable(),
  likes: z.number().nullable(),
  replies: z.number().nullable(),
  shares: z.number().nullable(),
  avg_view_duration_s: z.number().nullable(),
  avg_view_pct: z.number().nullable(),
});
const jsonObject = z.record(z.string(), z.unknown());

const postReport = z.object({
  draft_id: z.string(),
  platform,
  url: z.string(),
  published_at: z.string(),
  title: z.string().nullable(),
  caption_excerpt: z.string(),
  clip_id: z.string(),
  age_hours: z.number().nullable(),
  source: z.enum(['cached', 'live', 'synthetic', 'stored', 'none']),
  synthetic: z.boolean(),
  stale: z.boolean(),
  snapshot_at: z.string().nullable(),
  metrics: metricSet,
  notes: z.array(z.string()),
});
const errorEntry = z.object({
  code: z.string(),
  message: z.string(),
  platform: platform.optional(),
  draft_id: z.string().optional(),
  refresh_needed: z.boolean().optional(),
  retry_after_s: z.number().nullable().optional(),
  category: z.string().optional(),
});
const compareRow = z.object({
  rank: z.number(),
  draft_id: z.string(),
  platform,
  title: z.string().nullable(),
  caption_excerpt: z.string(),
  clip_id: z.string(),
  published_at: z.string(),
  age_hours: z.number(),
  value: z.number(),
  per_hour: z.number().nullable(),
  metrics: metricSet,
  engagement_rate: z.number().nullable(),
  synthetic: z.boolean(),
  clip: z.object({ duration_s: z.number().nullable(), hook: jsonObject, signals: jsonObject }).nullable(),
});

const MAX_REPORT_BYTES = 200_000;

export function registerTools(server: McpServer, ctx: AppContext): void {
  defineTool(
    server,
    'fetch_metrics',
    {
      description:
        'Fetch current engagement metrics for published posts and store a timestamped snapshot. With no draft_ids it covers posts from the last window_days (default 30). ' +
        'Metrics the platform does not provide are null, never 0. If a platform is rate limited or needs re-authentication, stored snapshots are returned with stale=true and an entry in errors. ' +
        'Simulated or demo posts return deterministic made-up numbers with synthetic=true: say so to the user.',
      input: z.object({
        draft_ids: z.array(draftId).min(1).max(50).optional(),
        window_days: windowDays,
        force_refresh: z.boolean().default(false),
        limit: z.number().int().min(1).max(100).default(25),
      }).strict(),
      output: z.object({
        type: z.literal('metrics_report'),
        window_days: z.number(),
        generated_at: z.string(),
        synthetic: z.boolean(),
        stale: z.boolean(),
        latest_snapshot_at: z.string().nullable(),
        message: z.string().nullable(),
        posts: z.array(postReport),
        errors: z.array(errorEntry),
      }),
    },
    async (a, tool) => ({ type: 'metrics_report' as const, ...(await fetchMetrics(ctx, a, tool.signal)) }),
  );

  defineTool(
    server,
    'get_post_timeseries',
    {
      description: 'Return every stored snapshot for one published post in time order, to describe growth over time.',
      input: z.object({ draft_id: draftId }).strict(),
      output: z.object({
        type: z.literal('post_timeseries'),
        draft_id: z.string(),
        platform,
        published_at: z.string(),
        points: z.array(z.object({ taken_at: z.string(), age_hours: z.number(), synthetic: z.boolean(), source: z.string(), metrics: metricSet })),
      }),
    },
    async (a) => {
      const post = withSocial(ctx, (s) => (s ? listPosts(s, { draftIds: [a.draft_id], limit: 1 })[0] : undefined));
      if (!post) throw new ToolError('NOT_FOUND', `No published post for draft ${a.draft_id}`);
      return {
        type: 'post_timeseries' as const,
        draft_id: post.draft_id,
        platform: post.platform,
        published_at: new Date(post.published_at).toISOString(),
        points: timeseries(ctx.db, post.draft_id).map((s) => ({
          taken_at: new Date(s.taken_at).toISOString(), age_hours: s.age_hours, synthetic: s.synthetic, source: s.source, metrics: metricsOf(s),
        })),
      };
    },
  );

  defineTool(
    server,
    'compare_posts',
    {
      description:
        'Rank published posts by a metric using their latest stored snapshot (call fetch_metrics first). Count metrics are divided by hours since publication by default. ' +
        'Rows include the clip features logged at render time. If sample_size is below 3, do not draw ranking-based conclusions.',
      input: z.object({
        window_days: windowDays,
        rank_by: z.enum(RANK_METRICS).default('views'),
        normalize_by_hours: z.boolean().default(true),
        limit: z.number().int().min(1).max(100).default(25),
      }).strict(),
      output: z.object({
        type: z.literal('post_comparison'),
        window_days: z.number(),
        rank_by: z.enum(RANK_METRICS),
        normalized: z.boolean(),
        sample_size: z.number(),
        small_sample: z.boolean(),
        synthetic: z.boolean(),
        message: z.string().nullable(),
        rows: z.array(compareRow),
        unranked: z.array(z.object({ draft_id: z.string(), reason: z.string() })),
      }),
    },
    async (a) => ({ type: 'post_comparison' as const, ...comparePosts(ctx, a) }),
  );

  defineTool(
    server,
    'log_clip_features',
    {
      description: 'Record the hook rationale and signal summary for a rendered clip so later séances can relate performance to features. Replaces earlier values for the same clip.',
      input: z.object({
        clip_id: z.string().min(1).max(64),
        duration_s: z.number().min(0).max(36000).optional(),
        hook: jsonObject,
        signals: jsonObject,
      }).strict(),
      output: z.object({ type: z.literal('clip_features_logged'), clip_id: z.string() }),
    },
    async (a) => {
      const hook = JSON.stringify(a.hook);
      const signals = JSON.stringify(a.signals);
      if (hook.length + signals.length > 50_000) throw new ToolError('LIMIT_EXCEEDED', 'hook and signals are too large (50 KB max)');
      ctx.db
        .prepare(
          `INSERT INTO clip_features (clip_id, hook_json, signals_json, duration_s, created_at) VALUES (?,?,?,?,?)
           ON CONFLICT(clip_id) DO UPDATE SET hook_json=excluded.hook_json, signals_json=excluded.signals_json, duration_s=excluded.duration_s, created_at=excluded.created_at`,
        )
        .run(a.clip_id, hook, signals, a.duration_s ?? null, ctx.now());
      return { type: 'clip_features_logged' as const, clip_id: a.clip_id };
    },
  );

  defineTool(
    server,
    'save_seance',
    {
      description: 'Store a finished séance report (findings, recommendations, ranked table) so the user can reopen it later.',
      input: z.object({ window_days: windowDays, rank_by: z.enum(RANK_METRICS), report: jsonObject }).strict(),
      output: z.object({ type: z.literal('seance_saved'), seance_id: z.string(), created_at: z.string() }),
    },
    async (a) => {
      const json = JSON.stringify(a.report);
      if (json.length > MAX_REPORT_BYTES) throw new ToolError('LIMIT_EXCEEDED', 'The séance report is too large (200 KB max)');
      const id = `s_${randomBytes(5).toString('hex')}`;
      const now = ctx.now();
      ctx.db.prepare('INSERT INTO seances (id, created_at, window_days, rank_by, report_json) VALUES (?,?,?,?,?)').run(id, now, a.window_days, a.rank_by, json);
      return { type: 'seance_saved' as const, seance_id: id, created_at: new Date(now).toISOString() };
    },
  );

  const seanceId = z.string().regex(/^s_[0-9a-f]{10}$/, 'must look like s_0123456789');
  defineTool(
    server,
    'get_seance',
    {
      description: 'Reopen a saved séance report.',
      input: z.object({ seance_id: seanceId }).strict(),
      output: z.object({ type: z.literal('seance'), seance_id: z.string(), created_at: z.string(), window_days: z.number(), rank_by: z.string(), report: jsonObject }),
    },
    async (a) => {
      const r = ctx.db.prepare('SELECT * FROM seances WHERE id=?').get(a.seance_id) as
        | { id: string; created_at: number; window_days: number; rank_by: string; report_json: string }
        | undefined;
      if (!r) throw new ToolError('NOT_FOUND', `Séance ${a.seance_id} not found`);
      return { type: 'seance' as const, seance_id: r.id, created_at: new Date(r.created_at).toISOString(), window_days: r.window_days, rank_by: r.rank_by, report: JSON.parse(r.report_json) };
    },
  );

  defineTool(
    server,
    'list_seances',
    {
      description: 'List saved séances, newest first.',
      input: z.object({ limit: z.number().int().min(1).max(50).default(10) }).strict(),
      output: z.object({
        type: z.literal('seance_list'),
        seances: z.array(z.object({ seance_id: z.string(), created_at: z.string(), window_days: z.number(), rank_by: z.string() })),
      }),
    },
    async (a) => ({
      type: 'seance_list' as const,
      seances: (ctx.db.prepare('SELECT id, created_at, window_days, rank_by FROM seances ORDER BY created_at DESC, id LIMIT ?').all(a.limit) as {
        id: string; created_at: number; window_days: number; rank_by: string;
      }[]).map((r) => ({ seance_id: r.id, created_at: new Date(r.created_at).toISOString(), window_days: r.window_days, rank_by: r.rank_by })),
    }),
  );
}
