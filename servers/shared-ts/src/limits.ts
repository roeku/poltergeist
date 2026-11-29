export type Platform = 'x' | 'youtube' | 'tiktok' | 'instagram' | 'facebook';
export const PLATFORMS = ['x', 'youtube', 'tiktok', 'instagram', 'facebook'] as const satisfies readonly Platform[];

export interface LimitIssue {
  field: string;
  limit: number;
  actual: number;
}

const URL_RE = /https?:\/\/[^\s]+/gi;
const X_URL_WEIGHT = 23;

/** X weighted length (twitter-text v3 defaults): URLs count 23, code points outside the Latin ranges count 2. */
export function xWeightedLength(text: string): number {
  let len = 0;
  const stripped = text.replace(URL_RE, () => {
    len += X_URL_WEIGHT;
    return '';
  });
  for (const ch of stripped.normalize('NFC')) {
    const cp = ch.codePointAt(0) ?? 0;
    const light =
      (cp >= 0x0000 && cp <= 0x10ff) ||
      (cp >= 0x2000 && cp <= 0x200d) ||
      (cp >= 0x2010 && cp <= 0x201f) ||
      (cp >= 0x2032 && cp <= 0x2037);
    len += light ? 1 : 2;
  }
  return len;
}

export const hasUrl = (s: string): boolean => new RegExp(URL_RE.source, 'i').test(s);

export function composeXText(caption: string, hashtags: string[]): string {
  return hashtags.length ? `${caption}\n\n${hashtags.map((h) => `#${h}`).join(' ')}` : caption;
}

/** Three or more lines that start with a time (00:00 Title): the chapters of a long video, which is not a Short. */
export function hasChapters(text: string): boolean {
  return text.split(/\r?\n/).filter((l) => /^\s*(?:\d{1,2}:)?\d{1,2}:\d{2}\s+\S/.test(l)).length >= 3;
}
export function composeYouTubeDescription(caption: string, hashtags: string[]): string {
  const tags = hashtags.map((h) => `#${h}`);
  // A description with chapters belongs to a long video (item 2c), so it does not get the Shorts tag.
  if (!hasChapters(caption) && !tags.some((t) => t.toLowerCase() === '#shorts')) tags.push('#Shorts');
  return `${caption}\n\n${tags.join(' ')}`;
}

export function normalizeHashtags(input: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input) {
    const tag = raw.trim().replace(/^#+/, '');
    if (!/^[\p{L}\p{N}_]{1,100}$/u.test(tag)) continue;
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

/** Instagram and Facebook Reels captions: caption plus hashtags, counted in UTF-16 code units (Instagram allows 2,200 characters and 30 hashtags). */
export function composeMetaCaption(caption: string, hashtags: string[]): string {
  return composeXText(caption, hashtags);
}
export const META_HASHTAG_MAX = 30;
/** TikTok's caption ("title" in its API), hashtags included, counted in UTF-16 code units. */
export function composeTikTokCaption(caption: string, hashtags: string[]): string {
  return composeXText(caption, hashtags);
}

export interface LimitConfig {
  xCaptionMax: number;
  ytTitleMax: number;
  ytDescriptionMax: number;
  tiktokCaptionMax: number;
  instagramCaptionMax: number;
  facebookCaptionMax: number;
}

export const DEFAULT_LIMITS: LimitConfig = { xCaptionMax: 280, ytTitleMax: 100, ytDescriptionMax: 5000, tiktokCaptionMax: 2200, instagramCaptionMax: 2200, facebookCaptionMax: 2200 };

/** The caption limit a draft is counted against. */
export const captionLimit = (platform: Platform, cfg: LimitConfig): number =>
  platform === 'x'
    ? cfg.xCaptionMax
    : platform === 'tiktok'
      ? cfg.tiktokCaptionMax
      : platform === 'instagram'
        ? cfg.instagramCaptionMax
        : platform === 'facebook'
          ? cfg.facebookCaptionMax
          : cfg.ytDescriptionMax;

export function limitsFromEnv(env: NodeJS.ProcessEnv): LimitConfig {
  const n = Number(env.POLTERGEIST_X_CHAR_LIMIT);
  return { ...DEFAULT_LIMITS, ...(Number.isInteger(n) && n > 0 ? { xCaptionMax: n } : {}) };
}

export function validateLimits(
  platform: Platform,
  f: { caption: string; hashtags: string[]; title?: string | null },
  cfg: LimitConfig,
): LimitIssue[] {
  const issues: LimitIssue[] = [];
  if (platform === 'x') {
    const actual = xWeightedLength(composeXText(f.caption, f.hashtags));
    if (actual > cfg.xCaptionMax) issues.push({ field: 'caption', limit: cfg.xCaptionMax, actual });
  } else if (platform === 'tiktok') {
    const actual = composeTikTokCaption(f.caption, f.hashtags).length;
    if (actual > cfg.tiktokCaptionMax) issues.push({ field: 'caption', limit: cfg.tiktokCaptionMax, actual });
  } else if (platform === 'instagram' || platform === 'facebook') {
    const actual = composeMetaCaption(f.caption, f.hashtags).length;
    const max = captionLimit(platform, cfg);
    if (actual > max) issues.push({ field: 'caption', limit: max, actual });
    if (platform === 'instagram' && f.hashtags.length > META_HASHTAG_MAX) issues.push({ field: 'hashtags', limit: META_HASHTAG_MAX, actual: f.hashtags.length });
  } else {
    const title = f.title ?? '';
    if ([...title].length > cfg.ytTitleMax) issues.push({ field: 'title', limit: cfg.ytTitleMax, actual: [...title].length });
    const desc = composeYouTubeDescription(f.caption, f.hashtags);
    if ([...desc].length > cfg.ytDescriptionMax) issues.push({ field: 'caption', limit: cfg.ytDescriptionMax, actual: [...desc].length });
  }
  return issues;
}

export function charCount(platform: Platform, f: { caption: string; hashtags: string[] }): { count: number } {
  return {
    count:
      platform === 'x'
        ? xWeightedLength(composeXText(f.caption, f.hashtags))
        : platform === 'tiktok'
          ? composeTikTokCaption(f.caption, f.hashtags).length
          : platform === 'instagram' || platform === 'facebook'
            ? composeMetaCaption(f.caption, f.hashtags).length
            : [...composeYouTubeDescription(f.caption, f.hashtags)].length,
  };
}

export function defaultYouTubeTitle(caption: string, max: number): string {
  const first = (caption.split('\n')[0] ?? '').trim();
  return [...first].slice(0, max).join('');
}
