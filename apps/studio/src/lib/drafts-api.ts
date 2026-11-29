import * as z from 'zod/v4';
import { mintApprovalToken, parseApprovalKey } from '@poltergeist/shared/approval-token';
import type { Caller as HostedCaller } from './hosted/mcp.ts';
import type { ToolOutcome } from './router/normalize.ts';
import { draftCard, postPlatform } from './agent/cards.ts';
import type { PoltergeistDataParts } from './ui-types.ts';

type Caller = Pick<HostedCaller, 'call'>;
export type DraftData = PoltergeistDataParts['draftCard'];
export type PostData = PoltergeistDataParts['postCard'];
export interface ApiFailure {
  status: number;
  code: string;
  message: string;
}
export type ApiResult<T> = { ok: true; value: T } | ({ ok: false } & ApiFailure);

const STATUS: Record<string, number> = {
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  STALE_APPROVAL: 409,
  APPROVAL_INVALID: 409,
  INVALID_TRANSITION: 409,
  NOT_APPROVED: 409,
  LIMIT_EXCEEDED: 413,
  RATE_LIMITED: 429,
  AUTH_REQUIRED: 409,
  SERVER_UNAVAILABLE: 503,
  FILE_NOT_FOUND: 409,
};
function fail(o: Extract<ToolOutcome, { ok: false }>): ApiResult<never> {
  return { ok: false, status: STATUS[o.error.code] ?? 502, code: o.error.code, message: o.error.message };
}
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function asDraft(data: unknown): ApiResult<DraftData> {
  const d = isObj(data) && isObj(data.draft) ? draftCard(data.draft) : null;
  return d ? { ok: true, value: d.data } : { ok: false, status: 502, code: 'BAD_RESPONSE', message: 'The social server returned something unexpected.' };
}

export async function readDraft(router: Caller, id: string): Promise<ApiResult<DraftData>> {
  const r = await router.call('social', 'get_draft', { draft_id: id }, { exact: true });
  return r.ok ? asDraft(r.data) : fail(r);
}

export const editInput = z
  .object({
    caption: z.string().min(1).max(10000).optional(),
    hashtags: z.array(z.string().min(1).max(101)).max(30).optional(),
    title: z.string().min(1).max(300).optional(),
    privacy: z.enum(['public', 'unlisted', 'private']).optional(),
    /** TikTok settings, chosen by the person on the card. Only the studio-role server accepts them. */
    tiktok: z
      .object({
        mode: z.enum(['direct', 'inbox']).optional(),
        privacyLevel: z.enum(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY']).optional(),
        allowComment: z.boolean().optional(),
        allowDuet: z.boolean().optional(),
        allowStitch: z.boolean().optional(),
        brandOrganic: z.boolean().optional(),
        brandContent: z.boolean().optional(),
        isAigc: z.boolean().optional(),
      })
      .strict()
      .refine((t) => Object.keys(t).length > 0)
      .optional(),
    /** Instagram and Facebook Reels settings, chosen by the person on the card. */
    meta: z.object({ aiGenerated: z.boolean() }).strict().optional(),
  })
  .strict();
const TIKTOK_FIELDS = { mode: 'mode', privacyLevel: 'privacy_level', allowComment: 'allow_comment', allowDuet: 'allow_duet', allowStitch: 'allow_stitch', brandOrganic: 'brand_organic', brandContent: 'brand_content', isAigc: 'is_aigc' } as const;
export async function editDraft(router: Caller, id: string, edit: z.infer<typeof editInput>): Promise<ApiResult<DraftData>> {
  const { tiktok, meta, ...rest } = edit;
  const options = tiktok
    ? Object.fromEntries(Object.entries(tiktok).map(([k, v]) => [TIKTOK_FIELDS[k as keyof typeof TIKTOK_FIELDS], v]))
    : meta
      ? { ai_generated: meta.aiGenerated }
      : undefined;
  // Settings go through the studio-role server: the agent's update_draft has no options field.
  const r = await router.call(options ? 'social-studio' : 'social', 'update_draft', { draft_id: id, ...rest, ...(options ? { options } : {}) }, { exact: true });
  return r.ok ? asDraft(r.data) : fail(r);
}
export interface CreatorInfo {
  simulated: boolean;
  nickname: string;
  username: string;
  avatarUrl: string | null;
  privacyOptions: ('PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'FOLLOWER_OF_CREATOR' | 'SELF_ONLY')[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxDurationS: number;
}
const PRIVACY = new Set(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY']);
/** The TikTok account a draft posts to and what it allows, read fresh each time the card opens (TikTok's posting rules). */
export async function tiktokCreatorInfo(router: Caller, id: string): Promise<ApiResult<CreatorInfo>> {
  const r = await router.call('social-studio', 'tiktok_creator_info', { draft_id: id });
  if (!r.ok) return fail(r);
  const d = r.data;
  const avatar = typeof d.avatar_url === 'string' && /^https:\/\//.test(d.avatar_url) ? d.avatar_url : null;
  return {
    ok: true,
    value: {
      simulated: d.simulated === true,
      nickname: typeof d.nickname === 'string' ? d.nickname : 'TikTok account',
      username: typeof d.username === 'string' ? d.username : '',
      avatarUrl: avatar,
      privacyOptions: (Array.isArray(d.privacy_options) ? d.privacy_options : []).filter((p): p is CreatorInfo['privacyOptions'][number] => typeof p === 'string' && PRIVACY.has(p)),
      commentDisabled: d.comment_disabled === true,
      duetDisabled: d.duet_disabled === true,
      stitchDisabled: d.stitch_disabled === true,
      maxDurationS: typeof d.max_duration_s === 'number' ? d.max_duration_s : 180,
    },
  };
}

export const approvalInput = z
  .object({ draftId: z.string().regex(/^d_[0-9a-f]{10}$/), rev: z.number().int().min(0), contentHash: z.string().min(8).max(200) })
  .strict();

/**
 * The only place an approval token is minted. It runs because the user clicked Approve on a card, and it signs what that card showed
 * (draft, revision, content hash). The social server refuses the token if the draft has changed since.
 */
export async function approveDraft(router: Caller, key: string | undefined, a: z.infer<typeof approvalInput>, userId = 'local'): Promise<ApiResult<DraftData>> {
  let k: string;
  try {
    k = parseApprovalKey(key);
  } catch {
    return { ok: false, status: 500, code: 'APPROVAL_KEY_MISSING', message: 'POLTERGEIST_APPROVAL_KEY is not set. Run npm run setup:env and restart the Studio.' };
  }
  const { token } = mintApprovalToken(k, { draft: a.draftId, rev: a.rev, h: a.contentHash, sub: userId });
  const r = await router.call('social-studio', 'approve_draft', { token }, { exact: true });
  return r.ok ? asDraft(r.data) : fail(r);
}

export async function publishApproved(router: Caller, id: string): Promise<ApiResult<PostData>> {
  const r = await router.call('social', 'publish_draft', { draft_id: id });
  if (!r.ok) return fail(r);
  const d = r.data;
  if (!isObj(d) || d.type !== 'post') return { ok: false, status: 502, code: 'BAD_RESPONSE', message: 'The social server returned something unexpected.' };
  return {
    ok: true,
    value: { draftId: String(d.draft_id), platform: postPlatform(d.platform), url: String(d.url), publishedAt: String(d.published_at), dryRun: d.dry_run === true },
  };
}
