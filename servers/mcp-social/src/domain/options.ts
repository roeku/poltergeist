import * as z from 'zod/v4';
import { ToolError } from '@poltergeist/shared';
import type { Platform } from './limits.ts';
/**
 * TikTok post settings (Content Posting API UX guidelines). The person chooses them on the draft card; the agent cannot.
 * - privacy_level has no default: it must be one the creator's account offers, picked by hand.
 * - Interactions start off and are turned on by the person.
 * - brand_content (a paid partnership) cannot be private.
 * - mode "inbox" sends the video to the creator's TikTok inbox to finish there, without a caption or settings.
 */
export const TIKTOK_PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'] as const;
export type TikTokPrivacy = (typeof TIKTOK_PRIVACY)[number];
export const tiktokOptionsSchema = z
  .object({
    mode: z.enum(['direct', 'inbox']).default('direct'),
    privacy_level: z.enum(TIKTOK_PRIVACY).nullable().default(null),
    allow_comment: z.boolean().default(false),
    allow_duet: z.boolean().default(false),
    allow_stitch: z.boolean().default(false),
    brand_organic: z.boolean().default(false),
    brand_content: z.boolean().default(false),
    is_aigc: z.boolean().default(false),
  })
  .strict();
export type TikTokOptions = z.infer<typeof tiktokOptionsSchema>;
export const DEFAULT_TIKTOK_OPTIONS: TikTokOptions = tiktokOptionsSchema.parse({});
/**
 * Instagram and Facebook Reels settings. Meta lets an app disclose that a reel was made or edited with AI
 * (`is_ai_generated`); the person decides on the card, the agent cannot.
 */
export const metaOptionsSchema = z.object({ ai_generated: z.boolean().default(false) }).strict();
export type MetaOptions = z.infer<typeof metaOptionsSchema>;
export const DEFAULT_META_OPTIONS: MetaOptions = metaOptionsSchema.parse({});
export const isMeta = (platform: Platform): platform is 'instagram' | 'facebook' => platform === 'instagram' || platform === 'facebook';
export function metaOptions(o: DraftOptions): MetaOptions {
  const r = metaOptionsSchema.safeParse(o);
  return r.success ? r.data : { ...DEFAULT_META_OPTIONS };
}
export type DraftOptions = Record<string, unknown>;
/** The options a draft starts with. Only TikTok has any. */
export const initialOptions = (platform: Platform): DraftOptions => (platform === 'tiktok' ? { ...DEFAULT_TIKTOK_OPTIONS } : isMeta(platform) ? { ...DEFAULT_META_OPTIONS } : {});
export function tiktokOptions(o: DraftOptions): TikTokOptions {
  const r = tiktokOptionsSchema.safeParse(o);
  return r.success ? r.data : { ...DEFAULT_TIKTOK_OPTIONS };
}
/** Merges a change into a draft's options and checks the combination. */
export function mergeOptions(platform: Platform, current: DraftOptions, patch: Record<string, unknown>): DraftOptions {
  if (isMeta(platform)) {
    const m = metaOptionsSchema.safeParse({ ...metaOptions(current), ...patch });
    if (!m.success) throw new ToolError('INVALID_INPUT', 'Those settings are not valid', { fields: m.error.issues.map((i) => ({ field: `options.${i.path.join('.')}`, reason: i.message })) });
    return m.data;
  }
  if (platform !== 'tiktok') throw new ToolError('INVALID_INPUT', 'Only TikTok, Instagram and Facebook drafts have post settings', { fields: [{ field: 'options', reason: `not used for ${platform}` }] });
  const r = tiktokOptionsSchema.safeParse({ ...tiktokOptions(current), ...patch });
  if (!r.success) throw new ToolError('INVALID_INPUT', 'Those TikTok settings are not valid', { fields: r.error.issues.map((i) => ({ field: `options.${i.path.join('.')}`, reason: i.message })) });
  const o = r.data;
  if (o.brand_content && o.privacy_level === 'SELF_ONLY') {
    throw new ToolError('INVALID_INPUT', 'Branded content cannot be private. Pick another privacy level first.', { fields: [{ field: 'options.privacy_level', reason: 'branded content cannot be SELF_ONLY' }] });
  }
  return o;
}
/** Why a draft cannot be approved yet, or null. */
export function approvalBlocker(platform: Platform, options: DraftOptions): string | null {
  if (platform !== 'tiktok') return null;
  const o = tiktokOptions(options);
  if (o.mode === 'direct' && !o.privacy_level) return 'Choose who can see this TikTok post before approving it.';
  return null;
}
