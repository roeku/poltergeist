import { basename, isAbsolute } from 'node:path';
import type { Caller } from '../hosted/mcp.ts';
import type { ShowCardData } from '../show-cards.ts';
import type { PoltergeistDataParts } from '../ui-types.ts';

type Parts = PoltergeistDataParts;
export type CardPart = { [K in keyof Parts]: { type: `data-${K}`; id: string; data: Parts[K] } }[keyof Parts];

export interface CardContext {
  router: Pick<Caller, 'call'>;
  /** Hook ranges shown earlier in this chat, to attach the score to a rendered clip. */
  knownHooks: () => { startS: number; endS: number; score: number }[];
  signal?: AbortSignal;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * The clip's path inside the user's own `clips/` folder on the media host, which is what the clip route serves, or null.
 * The media server reports paths such as `<data>/users/<id>/clips/clip_x.mp4`, with the home folder shortened to `~`; a relative `clips/clip_x.mp4` or
 * `clip_x.mp4` is accepted too. Anything with an unsafe segment is refused.
 */
export function clipRelPath(path: unknown): string | null {
  if (typeof path !== 'string' || !path) return null;
  // The media server shortens the home folder to `~` in what it returns.
  if (isAbsolute(path) || path.startsWith('~/')) return hostedClipRel(path);
  return safeRel(path.replace(/^(?:\.\/)?clips\//, '').split('/'));
}

/** Hosted clips live on the server host in the user's own `clips/` folder; the clip route serves paths relative to it. */
export function hostedClipRel(absPath: string): string | null {
  const parts = absPath.split('/');
  const at = parts.lastIndexOf('clips');
  if (at < 0 || at === parts.length - 1) return null;
  return safeRel(parts.slice(at + 1));
}
function safeRel(parts: string[]): string | null {
  return parts.length > 0 && parts.every((p) => /^[A-Za-z0-9._-]{1,128}$/.test(p) && p !== '.' && p !== '..') ? parts.join('/') : null;
}

const TIKTOK_PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'] as const;
const PLATFORMS = ['x', 'youtube', 'tiktok', 'instagram', 'facebook'] as const;
export const postPlatform = (p: unknown): (typeof PLATFORMS)[number] => PLATFORMS.find((x) => x === p) ?? 'x';
export function draftCard(d: Record<string, unknown>): Extract<CardPart, { type: 'data-draftCard' }> | null {
  const platform = PLATFORMS.find((x) => x === d.platform);
  if (typeof d.id !== 'string' || !platform) return null;
  const rel = clipRelPath(d.clip_path);
  const t = isObj(d.tiktok) ? d.tiktok : null;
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
      tiktok:
        platform === 'tiktok' && t
          ? {
              mode: t.mode === 'inbox' ? 'inbox' : 'direct',
              privacyLevel: TIKTOK_PRIVACY.find((p) => p === t.privacy_level) ?? null,
              allowComment: t.allow_comment === true,
              allowDuet: t.allow_duet === true,
              allowStitch: t.allow_stitch === true,
              brandOrganic: t.brand_organic === true,
              brandContent: t.brand_content === true,
              isAigc: t.is_aigc === true,
            }
          : null,
      meta: platform === 'instagram' || platform === 'facebook' ? { aiGenerated: isObj(d.meta) && d.meta.ai_generated === true } : null,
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

const isChannelId = (v: unknown): v is string => typeof v === 'string' && /^ch_[0-9a-f]{20}$/.test(v);
/** The card each "show" tool opens. Built from what the tool returned; the card loads its own live data from the Studio's routes. */
const INVITE_ROLES = ['viewer', 'editor', 'publisher', 'owner'] as const;
const SHOW_CARDS: Record<string, (o: Record<string, unknown>) => ShowCardData | null> = {
  show_review_queue: (o) => (o.type === 'review_queue' ? { kind: 'review' } : null),
  show_channel: (o) => (o.type === 'channel' ? { kind: 'channel', channelId: isChannelId(o.channel_id) ? o.channel_id : null } : o.type === 'no_channel' ? { kind: 'channels' } : null),
  list_channels: (o) => (o.type === 'channel_list' ? { kind: 'channels' } : null),
  show_library: (o) =>
    o.type === 'library'
      ? { kind: 'library', query: typeof o.query === 'string' && o.query ? o.query.slice(0, 100) : null, tags: arr(o.tags).filter((t): t is string => typeof t === 'string').map((t) => t.slice(0, 32)).slice(0, 5) }
      : null,
  show_formats: (o) => (o.type === 'formats' ? { kind: 'formats', channelId: isObj(o.channel) && isChannelId(o.channel.channel_id) ? o.channel.channel_id : null } : null),
  prepare_invitation: (o) =>
    o.type === 'invitation_form'
      ? { kind: 'invite', email: typeof o.email === 'string' && o.email ? o.email.slice(0, 254) : null, role: INVITE_ROLES.find((r) => r === o.role) ?? null }
      : null,
  show_connections: (o) => (o.type === 'connections' ? { kind: 'connections' } : null),
  show_schedule: (o) => (o.type === 'schedule' ? { kind: 'schedule' } : null),
};
/** A stable id per kind and subject, so showing the same card again replaces the earlier one. */
const showId = (c: ShowCardData): string => `show-${c.kind}${'channelId' in c && c.channelId ? `-${c.channelId}` : ''}`;
export function showCardPart(tool: string, output: Record<string, unknown>): Extract<CardPart, { type: 'data-showCard' }> | null {
  const data = SHOW_CARDS[tool]?.(output) ?? null;
  return data ? { type: 'data-showCard', id: showId(data), data } : null;
}
/**
 * Maps a finished tool call to the cards the user should see. Cards are built from the tool's real output, never from the model's text.
 * A later card with the same id replaces the earlier one in the chat.
 */
export async function cardsFor(tool: string, input: unknown, output: unknown, ctx: CardContext): Promise<CardPart[]> {
  if (!isObj(output) || output.type === 'error') return [];
  const shown = showCardPart(tool, output);
  if (shown) return [shown];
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
  if (tool === 'open_clip_editor' && output.type === 'clip_editor') {
    const editor = output.editor === 'reframe' || output.editor === 'captions' ? output.editor : 'range';
    return [
      {
        type: 'data-clipEditor',
        id: `editor-${str(output.clip_id)}`,
        data: { clipId: str(output.clip_id), editor, analysisId: typeof output.analysis_id === 'string' ? output.analysis_id : null, transcriptId: typeof output.transcript_id === 'string' ? output.transcript_id : null },
      },
    ];
  }
  if (tool === 'render_explainer' && output.type === 'explainer') {
    return [
      {
        type: 'data-explainerCard',
        id: `explainer-${str(output.explainer_id)}`,
        data: {
          videoId: str(output.video_id),
          explainerId: str(output.explainer_id),
          title: typeof output.title === 'string' ? output.title : null,
          fileName: clipRelPath(output.path),
          durationS: num(output.duration_s),
          sizeBytes: num(output.size_bytes),
          width: num(output.width, 1920),
          height: num(output.height, 1080),
          scenes: num(output.scenes),
          notes: arr(output.notes).filter((n): n is string => typeof n === 'string'),
        },
      },
    ];
  }
  if ((tool === 'render_clip' || tool === 'render_lofi' || tool === 'render_clip_spec' || tool === 'render_story_scene') && output.type === 'clip') {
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
          fileName: clipRelPath(output.path),
          srtName: clipRelPath(output.srt_path),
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
    const c = draftCard(output.draft);
    return c ? [c] : [];
  }
  if (tool === 'list_drafts' && output.type === 'draft_list') {
    return arr(output.drafts).filter(isObj).map((d) => draftCard(d)).filter((c): c is NonNullable<typeof c> => c !== null);
  }
  if (tool === 'publish_draft' && output.type === 'post') {
    const platform = postPlatform(output.platform);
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
