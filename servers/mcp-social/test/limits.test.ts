import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS, composeYouTubeDescription, normalizeHashtags, validateLimits, xWeightedLength } from '../src/domain/limits.ts';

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
  it('normalizes hashtags', () => {
    expect(normalizeHashtags(['#Spooky', 'spooky', ' ghost ', 'bad tag', '##x'])).toEqual(['Spooky', 'ghost', 'x']);
  });
});
