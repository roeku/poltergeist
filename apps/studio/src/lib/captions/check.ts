/**
 * Deterministic caption checks (Req 27.4, design 14.11). The same input always gives the same result; no model runs here.
 * Used by the check_caption tool and by the agent's approval policy, which refuses a draft that has errors.
 */
import { composeMetaCaption, composeTikTokCaption, composeXText, composeYouTubeDescription, hasUrl, normalizeHashtags, xWeightedLength } from '@poltergeist/shared/limits';
import { PLATFORM_RULES, type CaptionPlatform } from './rules.generated.ts';

export type { CaptionPlatform };
export type CaptionField = 'caption' | 'title' | 'hashtags';
export type CaptionIssueCode =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'TITLE_MISSING'
  | 'TITLE_TOO_LONG'
  | 'TOO_MANY_HASHTAGS'
  | 'BAD_HASHTAG'
  | 'BANNED_WORD'
  | 'RETENTION_CLAIM'
  | 'LINK';
export interface CaptionIssue {
  code: CaptionIssueCode;
  severity: 'error' | 'warning';
  field: CaptionField;
  message: string;
}
export interface CaptionInput {
  caption?: string;
  title?: string | null;
  hashtags?: string[];
}
export interface CaptionCheck {
  ok: boolean;
  platform: CaptionPlatform | null;
  length: { count: number; max: number } | null;
  hashtagCount: number;
  issues: CaptionIssue[];
}

/**
 * Phrases that present a prediction or a heuristic as measured audience behaviour. The predicted-response signal
 * (TRIBE v2) and the hook scores are estimates; post copy must not claim they measured or proved anything.
 */
const RETENTION_CLAIMS: { re: RegExp; what: string }[] = [
  { re: /\b(?:audience|viewer|watch)[- ]?(?:retention|time)\b/i, what: 'audience retention or watch time' },
  { re: /\bretention\s+(?:rate|score|curve|data|graph)\b/i, what: 'a retention figure' },
  { re: /\bproven\s+to\s+(?:hold|keep|grab|hook|go\s+viral|perform|retain)\b/i, what: 'proof that the clip performs' },
  { re: /\bscientifically\s+(?:proven|tested|shown)\b/i, what: 'scientific proof' },
  { re: /\b(?:brain|neuro|fmri)[- ]?(?:scan|data|tested|proven|science|approved|optimi[sz]ed)\b/i, what: 'brain measurements' },
  { re: /\btribe\s*v?2\b/i, what: 'the predicted-response model' },
  { re: /\bguaranteed\s+(?:to\s+go\s+viral|viral|views|to\s+hook)\b/i, what: 'guaranteed performance' },
  { re: /\b\d{1,3}\s?%\s+(?:of\s+viewers|retention|watch(?:ed)?\s+(?:to\s+the\s+end|it\s+all))\b/i, what: 'a share of viewers' },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-word match on a side that starts or ends with a word character; literal otherwise (emoji, punctuation). */
function bannedMatcher(word: string): RegExp {
  const left = /^\w/.test(word) ? '\\b' : '';
  const right = /\w$/.test(word) ? '\\b' : '';
  return new RegExp(`${left}${escapeRe(word).replace(/'/g, "['’]")}${right}`, 'iu');
}
const MATCHERS = Object.fromEntries(
  Object.entries(PLATFORM_RULES).map(([p, r]) => [p, r.bannedWords.map((w) => ({ word: w, re: bannedMatcher(w) }))]),
) as Record<CaptionPlatform, { word: string; re: RegExp }[]>;

const INLINE_TAG = /(?:^|\s)#([\p{L}\p{N}_]{1,100})/gu;
const isPlatform = (p: unknown): p is CaptionPlatform => typeof p === 'string' && Object.hasOwn(PLATFORM_RULES, p);

/**
 * Check a post. Fields left undefined are not checked, so a partial update can be checked on what it changes.
 * With no platform (an update that does not name one), only the platform-independent checks run.
 */
/**
 * `channelBanned` adds the séance channel's own banned words (Req 28.6); they apply on every platform.
 */
export function checkCaption(platformIn: unknown, input: CaptionInput, channelBanned: readonly string[] = []): CaptionCheck {
  const platform = isPlatform(platformIn) ? platformIn : null;
  const issues: CaptionIssue[] = [];
  const add = (code: CaptionIssueCode, severity: CaptionIssue['severity'], field: CaptionField, message: string) => issues.push({ code, severity, field, message });
  const caption = input.caption;
  const title = input.title ?? undefined;
  const rawTags = input.hashtags;
  const tags = rawTags ? normalizeHashtags(rawTags) : undefined;
  if (rawTags && tags && tags.length < new Set(rawTags.map((t) => t.trim().replace(/^#+/, '').toLowerCase())).size) {
    add('BAD_HASHTAG', 'warning', 'hashtags', 'Some hashtags were dropped: use letters, digits and underscores only, without spaces.');
  }

  const texts: { field: CaptionField; text: string }[] = [];
  if (caption !== undefined) texts.push({ field: 'caption', text: caption });
  if (title !== undefined) texts.push({ field: 'title', text: title });
  if (tags) texts.push({ field: 'hashtags', text: tags.join(' ') });

  for (const { field, text } of texts) {
    for (const c of RETENTION_CLAIMS) {
      if (c.re.test(text)) add('RETENTION_CLAIM', 'error', field, `The ${field} claims ${c.what}. Hook scores and the predicted-response signal are estimates, not measured audience behaviour. Remove the claim.`);
    }
  }

  const channelMatchers = channelBanned.filter((w) => w.trim()).map((w) => ({ word: w.trim(), re: bannedMatcher(w.trim()) }));
  for (const { field, text } of texts) {
    for (const m of channelMatchers) if (m.re.test(text)) add('BANNED_WORD', 'error', field, `Avoid "${m.word}": this channel's style guide bans it.`);
  }

  let length: CaptionCheck['length'] = null;
  let hashtagCount = 0;
  if (platform) {
    const rules = PLATFORM_RULES[platform];
    for (const { field, text } of texts) {
      for (const m of MATCHERS[platform]) if (m.re.test(text)) add('BANNED_WORD', 'error', field, `Avoid "${m.word}" in ${rules.label} posts.`);
    }
    if (caption !== undefined) {
      if (!caption.trim()) add('EMPTY', 'error', 'caption', platform === 'youtube' ? 'The description is empty.' : platform !== 'x' ? 'The caption is empty.' : 'The post is empty.');
      const t = tags ?? [];
      const count =
        platform === 'x'
          ? xWeightedLength(composeXText(caption, t))
          : platform === 'tiktok'
            ? composeTikTokCaption(caption, t).length
            : platform === 'instagram' || platform === 'facebook'
              ? composeMetaCaption(caption, t).length
              : [...composeYouTubeDescription(caption, t)].length;
      length = { count, max: rules.captionMax };
      if (count > rules.captionMax) {
        add(
          'TOO_LONG',
          'error',
          'caption',
          platform === 'x'
            ? `The post is ${count} weighted characters with hashtags; X allows ${rules.captionMax}.`
            : platform === 'tiktok' || platform === 'instagram' || platform === 'facebook'
              ? `The caption is ${count} characters with hashtags; ${rules.label} allows ${rules.captionMax}.`
              : `The description is ${count} characters with hashtags; YouTube allows ${rules.captionMax}.`,
        );
      }
      if (hasUrl(caption)) {
        add(
          'LINK',
          'warning',
          'caption',
          platform === 'x'
            ? 'The post has a link: it counts 23 characters and costs more to post through the X API.'
            : platform === 'tiktok' || platform === 'instagram'
              ? `Links in a ${rules.label} caption are not clickable.`
              : 'Links in a Shorts description are not clickable.',
        );
      }
    }
    if (caption !== undefined || tags) {
      const inline = new Set<string>();
      for (const m of (caption ?? '').matchAll(INLINE_TAG)) inline.add(m[1]!.toLowerCase());
      for (const t of tags ?? []) inline.add(t.toLowerCase());
      if (platform === 'youtube') inline.delete('shorts'); // added by the Studio
      hashtagCount = inline.size;
      if (hashtagCount > rules.hashtagsMax) add('TOO_MANY_HASHTAGS', 'error', 'hashtags', `${hashtagCount} hashtags; use at most ${rules.hashtagsMax} for ${rules.label}.`);
    }
    if (platform === 'youtube' && rules.titleMax !== null) {
      if (title === undefined) {
        if (caption !== undefined) add('TITLE_MISSING', 'error', 'title', 'A YouTube Short needs a title.');
      } else if (!title.trim()) add('TITLE_MISSING', 'error', 'title', 'The title is empty.');
      else if ([...title].length > rules.titleMax) add('TITLE_TOO_LONG', 'error', 'title', `The title is ${[...title].length} characters; YouTube allows ${rules.titleMax}.`);
    }
  }
  return { ok: !issues.some((i) => i.severity === 'error'), platform, length, hashtagCount, issues };
}

/** A short reason for the model when a draft is refused. */
export function captionRefusal(c: CaptionCheck): string {
  const errors = c.issues.filter((i) => i.severity === 'error').map((i) => i.message);
  return `The draft was not saved because the caption check failed: ${errors.join(' ')} Fix these and try again; call check_caption to test a version first.`;
}
