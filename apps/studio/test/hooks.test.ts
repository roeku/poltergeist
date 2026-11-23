import { describe, expect, it } from 'vitest';
import { durationOk, normalizeHooks, snapRange, type HookInput, type Word, type WordWindow } from '../src/lib/hooks.ts';

/** Builds words from "text" with a fixed pace; sentences end where the text has . ? or ! */
function speech(text: string, start = 0, perWord = 0.4, gap = 0.05): Word[] {
  const out: Word[] = [];
  let t = start;
  for (const w of text.split(/\s+/).filter(Boolean)) {
    out.push({ w, start: Math.round(t * 100) / 100, end: Math.round((t + perWord) * 100) / 100 });
    t += perWord + gap;
  }
  return out;
}

// 4 sentences, each 5 words: sentence starts at words 0, 5, 10, 15
const TEXT = 'One two three four five. Six seven eight nine ten. Eleven twelve thirteen fourteen fifteen. Sixteen seventeen eighteen nineteen twenty.';
const WORDS = speech(TEXT);
const DUR = 60;
const win = (words: Word[], edges = true): WordWindow => ({ words, fromStart: edges, toEnd: edges });
const hook = (start_s: number, end_s: number, score = 50, extra: Partial<HookInput> = {}): HookInput => ({ start_s, end_s, score, rationale: 'because', ...extra });
const ctx = (over: Partial<Parameters<typeof normalizeHooks>[1]> = {}) => ({ durationS: DUR, wordsFor: () => win(WORDS), ...over });

describe('snapRange', () => {
  it('moves a start that falls inside a word to the start of that word, with a little air', () => {
    const w = WORDS[2]!; // "three"
    const s = snapRange(win(WORDS), w.start + 0.1, 9, DUR, false)!;
    expect(s.startS).toBeCloseTo(w.start - 0.08, 2);
    expect(s.kind).toBe('word');
  });

  it('moves an end that falls inside a word to the end of that word', () => {
    const w = WORDS[7]!;
    const s = snapRange(win(WORDS), 0.1, w.start + 0.1, DUR, false)!;
    expect(s.endS).toBeCloseTo(w.end + 0.15, 2);
  });

  it('prefers a sentence boundary within two seconds so a clip does not start or stop mid-sentence', () => {
    const mid = WORDS[7]!; // inside sentence 2 ("eight")
    const s = snapRange(win(WORDS), mid.start, WORDS[13]!.start, DUR, true)!;
    const sentenceTwoStart = WORDS[5]!.start;
    const sentenceThreeEnd = WORDS[14]!.end;
    expect(s.kind).toBe('sentence');
    expect(s.startS).toBeCloseTo(sentenceTwoStart - 0.08, 2);
    expect(s.endS).toBeCloseTo(sentenceThreeEnd + 0.15, 2);
  });

  it('keeps plain word boundaries when no sentence boundary is within two seconds', () => {
    const long = speech('aa bb cc dd ee ff gg hh ii jj kk ll mm nn oo pp qq rr ss tt', 0, 0.4); // no punctuation at all
    const s = snapRange(win(long, false), long[4]!.start + 0.1, long[14]!.start + 0.1, DUR, true)!; // a window cut from the middle: its edges are not sentence boundaries
    expect(s.kind).toBe('word');
  });

  it('ignores a sentence boundary that is more than two seconds away', () => {
    const w = WORDS[7]!;
    const s = snapRange(win(WORDS), w.start, WORDS[8]!.end, DUR, true)!;
    expect(Math.abs(s.startS + 0.08 - WORDS[5]!.start)).toBeLessThan(2.1); // sentence 2 starts 2 words (about 0.9 s) earlier: allowed
    const far = speech('aa bb cc dd ee ff gg hh ii jj kk ll mm nn oo.', 0, 1.0, 0.1); // a sentence end 16 s away
    const f = snapRange(win(far), 5.0, 8.0, DUR, true)!;
    expect(f.kind).toBe('word');
  });

  it('never leaves the video', () => {
    const s = snapRange(win(WORDS), 0, 9, 8.5, false)!;
    expect(s.startS).toBeGreaterThanOrEqual(0);
    expect(s.endS).toBeLessThanOrEqual(8.5);
  });

  it('does not mistake the edge of a fetched window for a sentence boundary', () => {
    const mid = speech('aa bb cc dd ee ff gg hh ii jj kk ll mm nn oo pp', 20, 0.4); // a window cut out of the middle of a long monologue
    const cut = snapRange({ words: mid, fromStart: false, toEnd: false }, mid[3]!.start + 0.1, mid[12]!.start + 0.1, DUR, true)!;
    expect(cut.kind).toBe('word'); // the window's first and last words are not sentence boundaries
    const whole = snapRange({ words: mid, fromStart: true, toEnd: true }, mid[1]!.start + 0.1, mid[12]!.start + 0.1, DUR, true)!;
    expect(whole.kind).toBe('sentence'); // but they are when the window really begins at the first word
  });

  it('reports the speech itself apart from the air around it', () => {
    const s = snapRange(win(WORDS), WORDS[5]!.start, WORDS[9]!.end, DUR, false)!;
    expect(s.coreStart).toBe(WORDS[5]!.start);
    expect(s.coreEnd).toBe(WORDS[9]!.end);
    expect(s.startS).toBeLessThan(s.coreStart);
    expect(s.endS).toBeGreaterThan(s.coreEnd);
  });

  it('returns null with no speech, or a range with no words in it', () => {
    expect(snapRange(win([]), 0, 10, DUR, true)).toBeNull();
    expect(snapRange(win(WORDS), 50, 55, DUR, true)).toBeNull();
  });
});

describe('durationOk', () => {
  it('allows 10 percent either way of a requested length, and nothing outside', () => {
    expect(durationOk(8, 8)).toBe(true);
    expect(durationOk(8.8, 8)).toBe(true);
    expect(durationOk(7.2, 8)).toBe(true);
    expect(durationOk(8.81, 8)).toBe(false);
    expect(durationOk(7.19, 8)).toBe(false);
    expect(durationOk(30, 30)).toBe(true);
  });
  it('defaults to 15 to 60 seconds when no length was requested', () => {
    expect(durationOk(14.9, undefined)).toBe(false);
    expect(durationOk(15, undefined)).toBe(true);
    expect(durationOk(60, undefined)).toBe(true);
    expect(durationOk(60.1, undefined)).toBe(false);
  });
});

describe('normalizeHooks', () => {
  const t = (i: number) => WORDS[i]!;

  it('keeps a good hook, numbers it, and extracts the opening line and excerpt from the transcript', () => {
    const r = normalizeHooks([hook(t(5).start, t(14).end, 80)], ctx());
    expect(r.dropped).toEqual([]);
    expect(r.kept).toHaveLength(1);
    const h = r.kept[0]!;
    expect(h.id).toBe('h1');
    expect(h.openingLine.startsWith('Six seven eight')).toBe(true);
    expect(h.excerpt).toContain('Eleven twelve');
    expect(h.durationS).toBeCloseTo(h.endS - h.startS, 2);
  });

  it('orders by score and ids follow that order', () => {
    const r = normalizeHooks([hook(t(0).start, t(4).end, 40), hook(t(10).start, t(14).end, 90)], ctx());
    expect(r.kept.map((h) => [h.id, h.score])).toEqual([['h1', 90], ['h2', 40]]);
  });

  it('drops the lower-scoring one when two overlap, and says which one won', () => {
    const r = normalizeHooks([hook(t(0).start, t(9).end, 60), hook(t(5).start, t(14).end, 90)], ctx());
    expect(r.kept.map((h) => h.score)).toEqual([90]);
    expect(r.dropped).toHaveLength(1);
    expect(r.dropped[0]!.score).toBe(60);
    expect(r.dropped[0]!.reason).toMatch(/overlaps a higher-scoring hook/);
  });

  it('allows neighbouring sentences, and never lets their rendered ranges overlap', () => {
    const r = normalizeHooks([hook(t(0).start, t(4).end, 60), hook(t(5).start, t(9).end, 50), hook(t(10).start, t(14).end, 40)], ctx());
    expect(r.kept).toHaveLength(3);
    expect(r.dropped).toEqual([]);
    const byTime = [...r.kept].sort((a, b) => a.startS - b.startS);
    for (let i = 0; i + 1 < byTime.length; i++) expect(byTime[i]!.endS).toBeLessThanOrEqual(byTime[i + 1]!.startS);
  });

  it('keeps each neighbour\'s own speech when it splits the gap between them', () => {
    const r = normalizeHooks([hook(t(0).start, t(4).end, 60), hook(t(5).start, t(9).end, 50)], ctx());
    const [a, b] = [...r.kept].sort((x, y) => x.startS - y.startS);
    expect(a!.endS).toBeGreaterThanOrEqual(t(4).end);
    expect(b!.startS).toBeLessThanOrEqual(t(5).start);
    expect(a!.durationS).toBeCloseTo(a!.endS - a!.startS, 2);
    expect(b!.durationS).toBeCloseTo(b!.endS - b!.startS, 2);
  });

  it('still drops hooks whose speech really overlaps', () => {
    const r = normalizeHooks([hook(t(0).start, t(14).end, 60), hook(t(5).start, t(9).end, 90)], ctx());
    expect(r.kept.map((h) => h.score)).toEqual([90]);
    expect(r.dropped.map((d) => d.score)).toEqual([60]);
  });

  it('can resolve a near-overlap by snapping the later hook onto the next sentence', () => {
    // The second range starts inside sentence 2 but is closer to the start of sentence 3, so it moves there and no longer collides.
    const r = normalizeHooks([hook(t(0).start, t(9).end, 60), hook(t(8).start, t(14).end, 90)], ctx());
    expect(r.kept).toHaveLength(2);
    expect(r.dropped).toEqual([]);
  });

  it('keeps only the requested number and tells the model when it fell short', () => {
    const three = [hook(t(0).start, t(4).end, 70), hook(t(5).start, t(9).end, 60), hook(t(10).start, t(14).end, 50)];
    const capped = normalizeHooks(three, ctx({ count: 2 }));
    expect(capped.kept.map((h) => h.score)).toEqual([70, 60]);
    expect(capped.dropped[0]!.reason).toMatch(/only 2 were requested/);
    const short = normalizeHooks([hook(t(0).start, t(4).end, 70)], ctx({ count: 3 }));
    expect(short.issues.join(' ')).toMatch(/Only 1 usable hook instead of the 3 requested/);
  });

  it('flags a length that is not within 10 percent of the request, but still returns the hook', () => {
    const r = normalizeHooks([hook(t(0).start, t(14).end, 70)], ctx({ target: 4 }));
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0]!.issues.join(' ')).toMatch(/more than 10% away from the requested 4s/);
    expect(r.issues.join(' ')).toMatch(/length problem/);
  });

  it('uses word boundaries instead of sentences when sentence snapping would break the requested length', () => {
    // Sentence 2 is 5 words (~2.2 s). Ask for 2.2 s starting mid-sentence: snapping outward to whole sentences would add a lot.
    const r = normalizeHooks([hook(t(6).start, t(8).end, 70)], ctx({ target: 1.6 }));
    const h = r.kept[0]!;
    expect(Math.abs(h.durationS - 1.6)).toBeLessThanOrEqual(1.6 * 0.1 + 0.4); // within a word of the request, not stretched to a sentence
  });

  it('shortens an end that is past the video and says so', () => {
    const r = normalizeHooks([hook(t(15).start, 999, 70)], ctx({ durationS: 9 }));
    expect(r.kept[0]!.endS).toBeLessThanOrEqual(9);
    expect(r.kept[0]!.issues.join(' ')).toMatch(/past the video/);
  });

  it('drops a hook that starts after the video ends, one that is too short, and one with no speech to align to', () => {
    const r = normalizeHooks([hook(100, 120, 90), hook(5, 5.4, 80), hook(30, 40, 70)], ctx({ wordsFor: (h) => win(h.start_s === 30 ? [] : WORDS) }));
    expect(r.dropped.map((d) => d.reason)).toEqual(expect.arrayContaining([expect.stringMatching(/after the end of the video/), expect.stringMatching(/shorter than one second/)]));
    const noWords = r.kept.find((k) => k.requested.startS === 30);
    expect(noWords?.issues.join(' ')).toMatch(/no speech in this range/);
  });

  it('records what it changed, so the card can show it', () => {
    const w = t(7);
    const r = normalizeHooks([hook(w.start + 0.1, t(13).start + 0.1, 70)], ctx());
    const h = r.kept[0]!;
    expect(h.adjusted).not.toBe('none');
    expect(h.requested).toEqual({ startS: Math.round((w.start + 0.1) * 100) / 100, endS: Math.round((t(13).start + 0.1) * 100) / 100 });
    expect(h.issues.join(' ')).toMatch(/Moved to/);
  });

  it('passes factors through and tolerates none', () => {
    const r = normalizeHooks([hook(t(0).start, t(4).end, 70, { factors: { opening_line: 24, arc: 18 } })], ctx());
    expect(r.kept[0]!.factors).toEqual({ opening_line: 24, arc: 18 });
    expect(normalizeHooks([hook(t(0).start, t(4).end, 70)], ctx()).kept[0]!.factors).toEqual({});
  });

  it('is deterministic for equal scores (earlier first)', () => {
    const r = normalizeHooks([hook(t(10).start, t(14).end, 50), hook(t(0).start, t(4).end, 50)], ctx());
    expect(r.kept.map((h) => h.startS)).toEqual([...r.kept.map((h) => h.startS)].sort((a, b) => a - b));
  });
});
