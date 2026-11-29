import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS, composeYouTubeDescription, hasChapters, normalizeHashtags, validateLimits, xWeightedLength } from '../src/domain/limits.ts';

describe('limits', () => {
  it('counts URLs as 23 and emoji/CJK as 2', () => {
    expect(xWeightedLength('hi https://example.com/very/long/path?x=1')).toBe(3 + 23);
    expect(xWeightedLength('👻')).toBe(2);
    expect(xWeightedLength('日本')).toBe(4);
    expect(xWeightedLength('abc')).toBe(3);
  });
  it('flags X posts over 280 weighted characters including hashtags', () => {
    const ok = validateLimits('x', { caption: 'a'.repeat(270), hashtags: [] }, DEFAULT_LIMITS);
    expect(ok).toEqual([]);
    const bad = validateLimits('x', { caption: 'a'.repeat(270), hashtags: ['spooky', 'halloween'] }, DEFAULT_LIMITS);
    expect(bad[0]).toMatchObject({ field: 'caption', limit: 280 });
  });
  it('checks YouTube title and description limits and always adds #Shorts', () => {
    expect(composeYouTubeDescription('hi', ['a'])).toContain('#Shorts');
    expect(composeYouTubeDescription('hi', ['shorts'])).not.toMatch(/#Shorts\b.*#Shorts/i);
    expect(validateLimits('youtube', { caption: 'x', hashtags: [], title: 't'.repeat(101) }, DEFAULT_LIMITS)[0]).toMatchObject({ field: 'title', limit: 100 });
    expect(validateLimits('youtube', { caption: 'x'.repeat(5000), hashtags: [], title: 't' }, DEFAULT_LIMITS)[0]).toMatchObject({ field: 'caption' });
  });
  it('does not tag a long video with #Shorts when its description has chapters', () => {
    const chapters = 'Rain and tea.\n\n00:00 Rain\n03:10 Night bus\n1:02:40 Tea';
    expect(hasChapters(chapters)).toBe(true);
    expect(composeYouTubeDescription(chapters, ['lofi'])).not.toContain('#Shorts');
    expect(composeYouTubeDescription(chapters, ['lofi'])).toContain('#lofi');
    // two timestamps, or times in running text, are not chapters
    expect(hasChapters('00:00 intro\n01:00 outro')).toBe(false);
    expect(hasChapters('Meet me at 10:30 pm or 11:45 pm or 12:15 pm')).toBe(false);
    expect(composeYouTubeDescription('hi', [])).toContain('#Shorts');
  });
  it('normalizes hashtags', () => {
    expect(normalizeHashtags(['#Spooky', 'spooky', ' ghost ', 'bad tag', '##x'])).toEqual(['Spooky', 'ghost', 'x']);
  });
});
