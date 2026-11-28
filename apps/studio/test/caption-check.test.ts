import { execFileSync } from 'node:child_process';
import { DEFAULT_LIMITS } from '@poltergeist/shared/limits';
import { describe, expect, it } from 'vitest';
import { captionRefusal, checkCaption } from '../src/lib/captions/check.ts';
import { PLATFORM_RULES } from '../src/lib/captions/rules.generated.ts';

const codes = (c: ReturnType<typeof checkCaption>) => c.issues.map((i) => i.code);
const yt = (over: Partial<{ caption: string; title: string | null; hashtags: string[] }> = {}) =>
  checkCaption('youtube', { caption: 'Most videos lose people in the first second. Here is the fix.', title: 'Why most videos get skipped', hashtags: ['editing', 'creators'], ...over });

describe('checkCaption', () => {
  it('passes a clean post on both platforms', () => {
    expect(yt()).toMatchObject({ ok: true, issues: [], hashtagCount: 2 });
    expect(checkCaption('x', { caption: 'Most videos lose people in the first second.', hashtags: ['editing'] })).toMatchObject({ ok: true, issues: [] });
  });
  it('uses the social server limits', () => {
    expect(PLATFORM_RULES.x.captionMax).toBe(DEFAULT_LIMITS.xCaptionMax);
    expect(PLATFORM_RULES.youtube.captionMax).toBe(DEFAULT_LIMITS.ytDescriptionMax);
    expect(PLATFORM_RULES.youtube.titleMax).toBe(DEFAULT_LIMITS.ytTitleMax);
  });
  it('counts X weighted length with hashtags, and warns about links', () => {
    const long = checkCaption('x', { caption: 'a'.repeat(271), hashtags: ['editing'] });
    expect(long.ok).toBe(false);
    expect(long.length).toEqual({ count: 271 + 2 + 8, max: 280 });
    expect(codes(long)).toContain('TOO_LONG');
    const emoji = checkCaption('x', { caption: '😀'.repeat(141), hashtags: [] });
    expect(emoji.length?.count).toBe(282);
    const link = checkCaption('x', { caption: 'Watch https://example.com/x', hashtags: [] });
    expect(link).toMatchObject({ ok: true });
    expect(codes(link)).toEqual(['LINK']);
  });
  it('checks TikTok captions: 2200 characters with hashtags, no title, its own banned phrases', () => {
    expect(checkCaption('tiktok', { caption: 'The case nobody could close.', hashtags: ['truecrime'] })).toMatchObject({ ok: true, length: { max: DEFAULT_LIMITS.tiktokCaptionMax } });
    expect(codes(checkCaption('tiktok', { caption: 'a'.repeat(2190), hashtags: ['truecrime'] }))).toContain('TOO_LONG');
    expect(codes(checkCaption('tiktok', { caption: 'Follow for more cases', hashtags: [] }))).toContain('BANNED_WORD');
    expect(codes(checkCaption('tiktok', { caption: 'Watch https://example.com', hashtags: [] }))).toContain('LINK');
    expect(codes(checkCaption('tiktok', { caption: 'x', hashtags: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toContain('TOO_MANY_HASHTAGS');
  });
  it('checks the YouTube title', () => {
    expect(codes(yt({ title: undefined }))).toContain('TITLE_MISSING');
    expect(codes(yt({ title: '  ' }))).toContain('TITLE_MISSING');
    expect(codes(yt({ title: 'x'.repeat(101) }))).toContain('TITLE_TOO_LONG');
    expect(yt({ title: 'x'.repeat(100) }).ok).toBe(true);
  });
  it('limits hashtags, counting inline ones and not the #Shorts the Studio adds', () => {
    expect(codes(checkCaption('x', { caption: 'Hi #one', hashtags: ['two', 'three'] }))).toContain('TOO_MANY_HASHTAGS');
    expect(yt({ hashtags: ['a', 'b', 'c', 'd', 'e', 'Shorts'] }).ok).toBe(true);
    expect(codes(yt({ hashtags: ['a', 'b', 'c', 'd', 'e', 'f'] }))).toContain('TOO_MANY_HASHTAGS');
    expect(codes(yt({ hashtags: ['ok', 'not ok'] }))).toEqual(['BAD_HASHTAG']);
  });
  it('finds banned words whole-word, case-insensitive, with either apostrophe', () => {
    expect(codes(checkCaption('x', { caption: 'Here’s why this works', hashtags: [] }))).toContain('BANNED_WORD');
    expect(codes(yt({ caption: 'Full video: LINK IN BIO' }))).toContain('BANNED_WORD');
    expect(codes(checkCaption('x', { caption: 'A thread 🧵', hashtags: [] }))).toContain('BANNED_WORD');
    expect(yt({ caption: 'We delved into the archive.' }).ok).toBe(true); // "delve" is whole-word only
  });
  it('refuses claims of measured retention on every platform and field', () => {
    for (const text of ['90% of viewers watched to the end', 'Brain-tested hook', 'Proven to hold attention', 'Scored by TRIBE v2', 'Great audience retention', 'Scientifically proven opener']) {
      const c = checkCaption('x', { caption: text, hashtags: [] });
      expect(codes(c), text).toContain('RETENTION_CLAIM');
      expect(c.ok).toBe(false);
    }
    expect(codes(yt({ title: 'Neuro-optimized opener' }))).toContain('RETENTION_CLAIM');
    expect(codes(checkCaption(undefined, { caption: 'Brain data shows this works' }))).toEqual(['RETENTION_CLAIM']);
    expect(checkCaption('x', { caption: 'How we kept our team: employee retention tips', hashtags: [] }).ok).toBe(true);
  });
  it('checks only what a partial update changes', () => {
    expect(checkCaption(undefined, { hashtags: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toMatchObject({ ok: true, platform: null });
    expect(checkCaption('youtube', { hashtags: ['a'] })).toMatchObject({ ok: true });
    expect(captionRefusal(yt({ title: '' }))).toMatch(/The title is empty/);
  });
});

describe('scripts/sync-skills.mjs', () => {
  it('reports the generated rules and skill blocks as up to date', () => {
    expect(execFileSync(process.execPath, ['scripts/sync-skills.mjs', '--check'], { cwd: new URL('../../..', import.meta.url), encoding: 'utf8' })).toMatch(/up to date/);
  });
});
describe('channel banned words', () => {
  it('are refused on every platform and field, whole-word', () => {
    const c = checkCaption('youtube', { caption: 'An INSANE twist.', title: 'Case closed', hashtags: ['mystery'] }, ['insane', 'case closed']);
    expect(c.ok).toBe(false);
    expect(c.issues.filter((i) => i.code === 'BANNED_WORD').map((i) => i.field).sort()).toEqual(['caption', 'title']);
    expect(checkCaption(undefined, { caption: 'Insanely good' }, ['insane']).ok).toBe(true);
  });
});
describe('Instagram and Facebook Reels', () => {
  it('uses the social server limits and the caption wording', () => {
    expect(PLATFORM_RULES.instagram.captionMax).toBe(DEFAULT_LIMITS.instagramCaptionMax);
    expect(PLATFORM_RULES.facebook.captionMax).toBe(DEFAULT_LIMITS.facebookCaptionMax);
    const long = checkCaption('instagram', { caption: 'a'.repeat(2300), hashtags: [] });
    expect(codes(long)).toContain('TOO_LONG');
    expect(long.issues[0]!.message).toContain('Instagram allows 2200');
  });
  it('flags banned phrases and a link in an Instagram caption', () => {
    const c = checkCaption('instagram', { caption: 'Link in bio: https://example.com', hashtags: ['editing'] });
    expect(codes(c)).toEqual(expect.arrayContaining(['BANNED_WORD', 'LINK']));
  });
  it('passes a clean Facebook caption', () => {
    expect(checkCaption('facebook', { caption: 'Most videos lose people in the first second.', hashtags: ['editing'] })).toMatchObject({ ok: true, issues: [] });
  });
});
