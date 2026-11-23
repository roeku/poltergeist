import { realpathSync } from 'node:fs';
import { basename, isAbsolute, relative, sep } from 'node:path';
import type { McpRouter } from '../router/router.ts';
import type { PoltergeistDataParts } from '../ui-types.ts';

type Parts = PoltergeistDataParts;
export type CardPart = { [K in keyof Parts]: { type: `data-${K}`; id: string; data: Parts[K] } }[keyof Parts];

export interface CardContext {
  router: Pick<McpRouter, 'call'>;
  outputDir: string;
  /** Hook ranges shown earlier in this chat, to attach the score to a rendered clip. */
  knownHooks: () => { startS: number; endS: number; score: number }[];
  signal?: AbortSignal;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The path relative to the output directory, as the clip route wants it, or null if the file is not inside it. */
export function clipRelPath(outputDir: string, absPath: unknown): string | null {
  if (typeof absPath !== 'string' || !absPath) return null;
  if (!isAbsolute(absPath)) return cleanRel(absPath);
  const direct = cleanRel(relative(outputDir, absPath));
  if (direct) return direct;
  try {
    const resolved = cleanRel(relative(realpathSync(outputDir), absPath)); // the server may report the resolved path of a symlinked output dir
    if (resolved) return resolved;
  } catch {
    // fall through
  }
  return hostedClipRel(absPath);
}

/** Hosted clips live on the server host in the user's own `clips/` folder; the clip route serves paths relative to it. */
export function hostedClipRel(absPath: string): string | null {
  const parts = absPath.split('/');
  const at = parts.lastIndexOf('clips');
  if (at < 0 || at === parts.length - 1) return null;
  const rest = parts.slice(at + 1);
  return rest.every((p) => /^[A-Za-z0-9._-]{1,128}$/.test(p) && p !== '.' && p !== '..') ? rest.join('/') : null;
}
function cleanRel(rel: string): string | null {
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

export function draftCard(d: Record<string, unknown>, outputDir: string): Extract<CardPart, { type: 'data-draftCard' }> | null {
  const platform = d.platform;
  if (typeof d.id !== 'string' || (platform !== 'x' && platform !== 'youtube')) return null;
  const rel = clipRelPath(outputDir, d.clip_path);
  return {
    type: 'data-draftCard',
    id: `draft-${d.id}`,
    data: {
      draftId: d.id,
      platform,
      accountId: str(d.account_id),
      caption: str(d.caption),
      hashtags: arr(d.hashtags).filter((h): h is string => typeof h === 'string'),
      title: typeof d.title === 'string' ? d.title : null,
      privacy: d.privacy === 'public' || d.privacy === 'unlisted' ? d.privacy : 'private',
      state: d.state === 'APPROVED' || d.state === 'PUBLISHED' ? d.state : 'PENDING_APPROVAL',
      rev: num(d.rev),
      contentHash: str(d.content_hash),
      clipId: str(d.clip_id),
      clipFile: rel,
      charCount: num(d.char_count),
      charLimit: num(d.char_limit),
      simulated: d.simulated === true,
      warnings: arr(d.warnings).filter((w): w is string => typeof w === 'string'),
    },
  };
}

function seanceReport(report: unknown) {
  const r = isObj(report) ? report : {};
  const findings = arr(r.findings)
    .filter(isObj)
    .map((f) => ({ text: str(f.text), support: f.support === 'supported' ? ('supported' as const) : ('speculation' as const) }))
    .filter((f) => f.text);
  const recommendations = arr(r.recommendations)
    .filter(isObj)
    .map((x) => {
      const bits = [typeof x.duration_s === 'number' ? `${Math.round(x.duration_s)} s` : '', str(x.opening_style)].filter(Boolean);
      const text = str(x.text) || bits.join(', ');
      return { text, reason: str(x.reason) || null };
    })
    .filter((x) => x.text);
  return {
    topFinding: str(r.top_finding) || null,
    findings,
    recommendations,
    caveats: arr(r.caveats).filter((c): c is string => typeof c === 'string'),
  };
}

/**
 * Maps a finished tool call to the cards the user should see. Cards are built from the tool's real output, never from the model's text.
 * A later card with the same id replaces the earlier one in the chat.
 */
export async function cardsFor(tool: string, input: unknown, output: unknown, ctx: CardContext): Promise<CardPart[]> {
  if (!isObj(output) || output.type === 'error') return [];
  if (tool === 'propose_hooks' && output.type === 'hook_candidates') {
    const hooks = arr(output.hooks).filter(isObj);
    if (!hooks.length) return [];
    return [
      {
        type: 'data-hookCard',
        id: `hooks-${str(output.analysis_id) || str(output.transcript_id)}`,
        data: {
          videoId: str(output.video_id),
          transcriptId: str(output.transcript_id),
          analysisId: typeof output.analysis_id === 'string' ? output.analysis_id : null,
          videoDurationS: num(output.video_duration_s),
          targetDurationS: typeof output.target_duration_s === 'number' ? output.target_duration_s : null,
          hooks: hooks.map((h) => ({
            id: str(h.id),
            startS: num(h.startS),
            endS: num(h.endS),
            durationS: num(h.durationS),
            score: num(h.score),
            rationale: str(h.rationale),
            openingLine: str(h.openingLine),
            factors: isObj(h.factors) ? (Object.fromEntries(Object.entries(h.factors).filter(([, v]) => typeof v === 'number')) as Record<string, number>) : {},
            issues: arr(h.issues).filter((i): i is string => typeof i === 'string'),
            signals: arr(h.signals).filter(isObj).map((s) => ({
              name: str(s.name),
              stepS: num(s.stepS, 1),
              values: arr(s.values).map((v) => (typeof v === 'number' ? v : null)),
              z: typeof s.z === 'number' ? s.z : null,
            })),
          })),
          dropped: arr(output.dropped).filter(isObj).map((d) => ({ startS: num(d.startS), endS: num(d.endS), score: num(d.score), reason: str(d.reason) })),
          issues: arr(output.issues).filter((i): i is string => typeof i === 'string'),
        },
      },
    ];
  }
  if (tool === 'render_clip' && output.type === 'clip') {
    const startS = num(output.start_s);
    const endS = num(output.end_s);
    const match = ctx.knownHooks().find((h) => Math.abs(h.startS - startS) <= 0.5 && Math.abs(h.endS - endS) <= 0.5);
    return [
      {
        type: 'data-clipCard',
        id: `clip-${str(output.clip_id)}`,
        data: {
          clipId: str(output.clip_id),
          videoId: str(output.video_id),
          title: typeof output.title === 'string' ? output.title : null,
          fileName: clipRelPath(ctx.outputDir, output.path),
          srtName: clipRelPath(ctx.outputDir, output.srt_path),
          durationS: num(output.duration_s),
          sizeBytes: num(output.size_bytes),
          startS,
          endS,
          reframeUsed: str(output.reframe_used),
          profile: str(output.profile, 'default'),
          notes: arr(output.notes).filter((n): n is string => typeof n === 'string'),
          score: match ? match.score : null,
        },
      },
    ];
  }
  if ((tool === 'create_draft' || tool === 'update_draft' || tool === 'get_draft') && output.type === 'draft' && isObj(output.draft)) {
    const c = draftCard(output.draft, ctx.outputDir);
    return c ? [c] : [];
  }
  if (tool === 'list_drafts' && output.type === 'draft_list') {
    return arr(output.drafts).filter(isObj).map((d) => draftCard(d, ctx.outputDir)).filter((c): c is NonNullable<typeof c> => c !== null);
  }
  if (tool === 'publish_draft' && output.type === 'post') {
    const platform = output.platform === 'youtube' ? 'youtube' : 'x';
    return [
      {
        type: 'data-postCard',
        id: `post-${str(output.draft_id)}`,
        data: { draftId: str(output.draft_id), platform, url: str(output.url), publishedAt: str(output.published_at), dryRun: output.dry_run === true },
      },
    ];
  }
  if (tool === 'save_seance' && output.type === 'seance_saved' && isObj(input)) {
    const windowDays = num(input.window_days, 30);
    const rankBy = str(input.rank_by, 'views');
    // The numbers in the table come from the analytics server, not from the model's report.
    const cmp = await ctx.router.call('analytics', 'compare_posts', { window_days: windowDays, rank_by: rankBy }, { signal: ctx.signal });
    const d = cmp.ok && isObj(cmp.data) ? cmp.data : null;
    const rows = d
      ? arr(d.rows).filter(isObj).map((r) => ({
          rank: num(r.rank),
          draftId: str(r.draft_id),
          platform: str(r.platform),
          label: str(r.title) || str(r.caption_excerpt),
          value: num(r.value),
          perHour: typeof r.per_hour === 'number' ? r.per_hour : null,
          engagementRate: typeof r.engagement_rate === 'number' ? r.engagement_rate : null,
          synthetic: r.synthetic === true,
        }))
      : [];
    return [
      {
        type: 'data-seanceCard',
        id: `seance-${str(output.seance_id)}`,
        data: {
          seanceId: str(output.seance_id),
          windowDays,
          rankBy,
          sampleSize: d ? num(d.sample_size) : 0,
          smallSample: d ? d.small_sample === true : true,
          synthetic: d ? d.synthetic === true : false,
          message: d && typeof d.message === 'string' ? d.message : cmp.ok ? null : 'The ranked table could not be loaded.',
          rows,
          ...seanceReport(input.report),
        },
      },
    ];
  }
  return [];
}

export { basename };
