import * as z from 'zod/v4';
import type { AppContext } from '../context.ts';
import { accountFor } from '../auth/accounts.ts';
import { captionLimit, charCount, hasUrl, normalizeHashtags, type Platform } from '../domain/limits.ts';
import { isMeta, metaOptions, metaOptionsSchema, tiktokOptions, tiktokOptionsSchema } from '../domain/options.ts';
import type { DraftRow } from '../domain/drafts.ts';

export const platformSchema = z.enum(['x', 'youtube', 'tiktok', 'instagram', 'facebook']);
export const privacySchema = z.enum(['public', 'unlisted', 'private']);
export const draftIdSchema = z.string().regex(/^d_[0-9a-f]{10}$/, 'must look like d_0123456789');
export const hashtagsSchema = z.array(z.string().min(1).max(101)).max(30);

export const draftOut = z.object({
  id: z.string(),
  platform: platformSchema,
  account_id: z.string(),
  /** The connected account the draft posts as, or null for a simulated draft without one. */
  account: z.object({ id: z.string(), handle: z.string().nullable(), state: z.enum(['connected', 'NEEDS_REAUTH']) }).nullable(),
  caption: z.string(),
  hashtags: z.array(z.string()),
  title: z.string().nullable(),
  privacy: privacySchema,
  /** TikTok post settings chosen on the card; null for other platforms. */
  tiktok: tiktokOptionsSchema.nullable(),
  /** Instagram and Facebook Reels settings chosen on the card (AI disclosure); null for other platforms. */
  meta: metaOptionsSchema.nullable(),
  state: z.enum(['PENDING_APPROVAL', 'APPROVED', 'PUBLISHED']),
  rev: z.number(),
  content_hash: z.string(),
  clip_id: z.string(),
  clip_path: z.string(),
  char_count: z.number(),
  char_limit: z.number(),
  simulated: z.boolean(),
  warnings: z.array(z.string()),
  created_at: z.string(),
  updated_at: z.string(),
});

export const draftResult = z.object({ type: z.literal('draft'), draft: draftOut });
export const draftListResult = z.object({ type: z.literal('draft_list'), drafts: z.array(draftOut) });
export const postResult = z.object({
  type: z.literal('post'),
  draft_id: z.string(),
  platform: platformSchema,
  platform_post_id: z.string(),
  url: z.string(),
  published_at: z.string(),
  dry_run: z.boolean(),
  already_published: z.boolean(),
});

export function toDraftOut(ctx: AppContext, d: DraftRow): z.infer<typeof draftOut> {
  const limit = captionLimit(d.platform, ctx.limits);
  const warnings: string[] = [];
  if (d.platform === 'x' && hasUrl(d.caption)) warnings.push('x_url_costs_more');
  return {
    id: d.id,
    platform: d.platform,
    account_id: d.account_id,
    account: (() => {
      const acct = accountFor(ctx, d.platform, d.account_id);
      return acct ? { id: acct.id, handle: acct.handle, state: acct.state } : null;
    })(),
    caption: d.caption,
    hashtags: d.hashtags,
    title: d.title,
    privacy: d.privacy,
    tiktok: d.platform === 'tiktok' ? tiktokOptions(d.options) : null,
    meta: isMeta(d.platform) ? metaOptions(d.options) : null,
    state: d.state,
    rev: d.rev,
    content_hash: d.content_hash,
    clip_id: d.clip_id,
    clip_path: d.clip_path,
    char_count: charCount(d.platform as Platform, d).count,
    char_limit: limit,
    simulated: ctx.selectPublisher(d.platform, d.account_id).dryRun,
    warnings,
    created_at: new Date(d.created_at).toISOString(),
    updated_at: new Date(d.updated_at).toISOString(),
  };
}

export { normalizeHashtags };
