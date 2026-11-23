import * as z from 'zod/v4';
import { mintApprovalToken, parseApprovalKey } from '@poltergeist/shared/approval-token';
import type { Caller as HostedCaller } from './hosted/mcp.ts';
import type { ToolOutcome } from './router/normalize.ts';
import { draftCard } from './agent/cards.ts';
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

function asDraft(data: unknown, outputDir: string): ApiResult<DraftData> {
  const d = isObj(data) && isObj(data.draft) ? draftCard(data.draft, outputDir) : null;
  return d ? { ok: true, value: d.data } : { ok: false, status: 502, code: 'BAD_RESPONSE', message: 'The social server returned something unexpected.' };
}

export async function readDraft(router: Caller, id: string, outputDir: string): Promise<ApiResult<DraftData>> {
  const r = await router.call('social', 'get_draft', { draft_id: id });
  return r.ok ? asDraft(r.data, outputDir) : fail(r);
}

export const editInput = z
  .object({
    caption: z.string().min(1).max(10000).optional(),
    hashtags: z.array(z.string().min(1).max(101)).max(30).optional(),
    title: z.string().min(1).max(300).optional(),
    privacy: z.enum(['public', 'unlisted', 'private']).optional(),
  })
  .strict();

export async function editDraft(router: Caller, id: string, edit: z.infer<typeof editInput>, outputDir: string): Promise<ApiResult<DraftData>> {
  const r = await router.call('social', 'update_draft', { draft_id: id, ...edit });
  return r.ok ? asDraft(r.data, outputDir) : fail(r);
}

export const approvalInput = z
  .object({ draftId: z.string().regex(/^d_[0-9a-f]{10}$/), rev: z.number().int().min(0), contentHash: z.string().min(8).max(200) })
  .strict();

/**
 * The only place an approval token is minted. It runs because the user clicked Approve on a card, and it signs what that card showed
 * (draft, revision, content hash). The social server refuses the token if the draft has changed since.
 */
export async function approveDraft(router: Caller, key: string | undefined, a: z.infer<typeof approvalInput>, outputDir: string, userId = 'local'): Promise<ApiResult<DraftData>> {
  let k: string;
  try {
    k = parseApprovalKey(key);
  } catch {
    return { ok: false, status: 500, code: 'APPROVAL_KEY_MISSING', message: 'POLTERGEIST_APPROVAL_KEY is not set. Run npm run setup:env and restart the Studio.' };
  }
  const { token } = mintApprovalToken(k, { draft: a.draftId, rev: a.rev, h: a.contentHash, sub: userId });
  const r = await router.call('social-studio', 'approve_draft', { token });
  return r.ok ? asDraft(r.data, outputDir) : fail(r);
}

export async function publishApproved(router: Caller, id: string): Promise<ApiResult<PostData>> {
  const r = await router.call('social', 'publish_draft', { draft_id: id });
  if (!r.ok) return fail(r);
  const d = r.data;
  if (!isObj(d) || d.type !== 'post') return { ok: false, status: 502, code: 'BAD_RESPONSE', message: 'The social server returned something unexpected.' };
  return {
    ok: true,
    value: { draftId: String(d.draft_id), platform: d.platform === 'youtube' ? 'youtube' : 'x', url: String(d.url), publishedAt: String(d.published_at), dryRun: d.dry_run === true },
  };
}
