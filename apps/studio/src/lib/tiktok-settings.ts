import type { CreatorInfo } from './drafts-api.ts';
import type { PoltergeistDataParts } from './ui-types.ts';
export type TikTokCardSettings = NonNullable<PoltergeistDataParts['draftCard']['tiktok']>;
export type TikTokPrivacy = NonNullable<TikTokCardSettings['privacyLevel']>;
export const PRIVACY_LABEL: Record<TikTokPrivacy, string> = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends (followers you follow back)',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};
/** Why a TikTok draft cannot be approved yet, from its settings and what the account allows; null when it can. */
export function tiktokBlocker(t: TikTokCardSettings, info: CreatorInfo | null, infoError: string | null, disclose: boolean, durationS: number | null): string | null {
  if (infoError) return infoError;
  if (!info) return 'Loading the TikTok account…';
  if (durationS !== null && durationS > info.maxDurationS) return `This clip is ${Math.ceil(durationS)} s long; this TikTok account can post up to ${info.maxDurationS} s.`;
  if (t.mode === 'inbox') return null;
  if (!t.privacyLevel) return 'Choose who can see this video.';
  if (disclose && !t.brandOrganic && !t.brandContent) return 'You turned on content disclosure: choose Your brand, Branded content, or both.';
  return null;
}
