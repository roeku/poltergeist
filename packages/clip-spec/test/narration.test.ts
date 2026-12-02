/** Narration timing → scene timing: each scene starts on the word that introduces it, and its words appear as they are spoken. */
import { describe, expect, it } from 'vitest';
import { checkExplainer, displayWords, timeline, type ExplainerSpec } from '../src/explainer.ts';
import { alignExplainer, findCue, normalizeWord, revealTimes, sameWord, type NarrationWord } from '../src/narration.ts';
const TEXT = 'Every creator has ghosts. Not the fun kind. Ghost number one: the slow intro. You start with hey guys, welcome back, and half your viewers are gone. People decide in about two seconds whether to stay. So open with the most surprising thing you have. Cut the welcome. Start in the middle of the story.';
/** 0.4 s per word with a pause after each sentence, like a narrator. */
function narrate(text: string): { words: NarrationWord[]; durationS: number } {
  let t = 0.3;
  const words = text.split(/\s+/).map((w) => {
    const start = Math.round(t * 1000) / 1000;
    t += 0.4;
    const end = Math.round((t - 0.05) * 1000) / 1000;
    if (/[.:]$/.test(w)) t += 0.35;
    return { w, start, end };
  });
  return { words, durationS: Math.round((t + 0.5) * 1000) / 1000 };
}
const spec = (): ExplainerSpec =>
  ({
    v: 1,
    title: 'Five ghosts',
    aspect: '16:9',
    scenes: [
      { kind: 'title', title: 'Every creator has ghosts' },
      { kind: 'statement', text: 'Not the fun kind', cue: 'Not the fun kind', emphasis: 'fun' },
      { kind: 'statement', text: 'The slow intro', cue: 'Ghost number one the slow intro', emphasis: 'slow' },
      { kind: 'contrast', wrong: 'hey guys welcome back', right: 'start with the surprise', cue: 'You start with hey guys' },
      { kind: 'number', value: 2, label: 'seconds to decide', cue: 'People decide in about two seconds' },
      { kind: 'statement', text: 'Start in the middle of the story', cue: 'Start in the middle', emphasis: 'middle' },
    ],
    palette: { fields: ['#ffd23f', '#f4efe6'], accent: '#111111' },
  }) as ExplainerSpec;
describe('normalizeWord and sameWord', () => {
  it('ignores case, punctuation and accents, and allows one slip in a longer word', () => {
    expect(normalizeWord('Ghosts.')).toBe('ghosts');
    expect(normalizeWord("don’t")).toBe('dont');
    expect(sameWord('ghost', 'ghosts')).toBe(true);
    expect(sameWord('one', 'won')).toBe(false);
    expect(sameWord('', 'x')).toBe(false);
  });
});
describe('findCue', () => {
  const tw = narrate(TEXT).words.map((w) => normalizeWord(w.w));
  it('finds where the narrator says the cue, in order, from a position onward', () => {
    expect(findCue('Not the fun kind', tw, 1)).toBe(4);
    expect(findCue('Start in the middle', tw, 0)).toBe(tw.length - 7);
    expect(findCue('people decide in about two seconds', tw, 5)).toBeGreaterThan(5);
  });
  it('does not look backwards, and tolerates a missed word', () => {
    expect(findCue('Not the fun kind', tw, 10)).toBe(-1);
    expect(findCue('Ghost number one the quick intro', tw, 0)).toBe(findCue('Ghost number one', tw, 0));
  });
});
describe('alignExplainer', () => {
  const { words, durationS } = narrate(TEXT);
  const at = (w: string, nth = 0) => words.filter((x) => normalizeWord(x.w) === normalizeWord(w))[nth]!;
  it('starts each scene on the word that introduces it', () => {
    const r = alignExplainer(spec(), words, durationS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.spec.scenes.map((x) => x.startS);
    expect(s[0]).toBe(0);
    expect(s[1]).toBe(at('Not').start);
    expect(s[2]).toBe(at('Ghost').start);
    expect(s[3]).toBe(at('You').start);
    expect(s[4]).toBe(at('People').start);
    expect(s[5]).toBe(at('Start', 1).start);
    expect(r.spec.narrationS).toBe(durationS);
  });
  it('makes the scenes tile the narration with no gap and no overlap, ending where it ends', () => {
    const r = alignExplainer(spec(), words, durationS);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    const t = timeline(r.spec);
    expect(t.durationS).toBe(durationS);
    for (let i = 1; i < t.scenes.length; i++) expect(t.scenes[i]!.start).toBeCloseTo(t.scenes[i - 1]!.start + t.scenes[i - 1]!.duration, 3);
    const last = t.scenes[t.scenes.length - 1]!;
    expect(last.start + last.duration).toBeCloseTo(durationS, 3);
    expect(checkExplainer(r.spec).ok).toBe(true);
  });
  it('reveals each shown word when it is spoken', () => {
    const r = alignExplainer(spec(), words, durationS);
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    const sc = r.spec.scenes[3]!;
    const shown = displayWords(sc);
    expect(sc.revealS).toHaveLength(shown.length);
    // "hey guys welcome back" are spoken after "You start with"; the first shown word is "hey".
    expect(sc.revealS![0]).toBe(at('hey').start);
    expect(sc.revealS![1]).toBe(at('guys,').start);
    expect(sc.revealS![2]).toBe(at('welcome').start);
    for (let i = 1; i < sc.revealS!.length; i++) expect(sc.revealS![i]!).toBeGreaterThanOrEqual(sc.revealS![i - 1]!);
  });
  it('keeps reveal times inside the scene, in order, when words are not spoken as written', () => {
    const t = revealTimes(['alpha', 'beta', 'gamma', 'delta'], [{ w: 'alpha', start: 10, end: 10.3 }, { w: 'delta', start: 11, end: 11.3 }], 10, 13);
    expect(t[0]).toBe(10);
    expect(t[3]).toBe(11);
    expect(t[1]).toBeGreaterThan(10);
    expect(t[2]).toBeLessThan(11.01);
    expect(t.every((x, i) => i === 0 || x >= t[i - 1]!)).toBe(true);
    const none = revealTimes(['x', 'y'], [], 5, 8);
    expect(none[0]).toBeGreaterThanOrEqual(5.1);
    expect(none[1]).toBeLessThanOrEqual(7.75);
  });
  it('replaces any time the model wrote itself', () => {
    const s = spec();
    (s.scenes[2] as { startS?: number }).startS = 99;
    const r = alignExplainer(s, words, durationS);
    expect(r.ok && r.spec.scenes[2]!.startS).toBe(at('Ghost').start);
  });
  it('reports every problem at once: a missing cue, a cue not in the narration, a scene that is too short', () => {
    const s = spec();
    delete (s.scenes[1] as { cue?: string }).cue;
    (s.scenes[4] as { cue?: string }).cue = 'something nobody said';
    const bad = alignExplainer(s, words, durationS);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems.map((p) => p.field)).toEqual(['scenes.1.cue', 'scenes.4.cue']);
    const s2 = spec();
    (s2.scenes[1] as { cue?: string }).cue = 'Not the';
    (s2.scenes[2] as { cue?: string }).cue = 'the fun';
    const tight = alignExplainer(s2, words, durationS);
    expect(tight.ok).toBe(false);
    if (!tight.ok) expect(tight.problems[0]!.reason).toMatch(/at least 1.2 s/);
  });
  it('refuses an empty narration and an invalid spec', () => {
    expect(alignExplainer(spec(), [], 5).ok).toBe(false);
    expect(alignExplainer({ nope: 1 }, words, durationS).ok).toBe(false);
  });
});
