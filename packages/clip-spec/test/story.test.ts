/** Narration timing for a Story: each shot starts on the word that introduces it, and the agent supplies no time. */
import { describe, expect, it } from 'vitest';
import { alignStory, captionWord, timedStorySchema } from '../src/story.ts';
import { normalizeWord, type NarrationWord } from '../src/narration.ts';
const TEXT = 'The lamp had burned for sixty years. Then one night the keeper heard a knock. Nobody stood at the door. He walked down the long stair to the sea. The boat was gone.';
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
const story = () => ({
  title: 'The knock',
  cast: [{ id: 'keeper', facial: 'beard' as const }],
  shots: [
    { framing: 'subject_from_below' as const, things: [{ kind: 'lighthouse', lit: true }] },
    { framing: 'person_close' as const, cue: 'Then one night the keeper heard a knock', cast: [{ cast_id: 'keeper' }] },
    { framing: 'interior' as const, cue: 'Nobody stood at the door', things: [{ kind: 'door' }] },
    { framing: 'figure_on_path' as const, cue: 'He walked down the long stair', things: [{ kind: 'stair' }] },
  ],
});
describe('alignStory', () => {
  const { words, durationS } = narrate(TEXT);
  const at = (w: string, nth = 0) => words.filter((x) => normalizeWord(x.w) === normalizeWord(w))[nth]!;
  it('starts each shot on its cue and sets reveal times, caption words and the narration length', () => {
    const r = alignStory(story(), words, durationS);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.story.shots.map((s) => s.start_s)).toEqual([0, at('Then').start, at('Nobody').start, at('He').start]);
    expect(r.story.narration_s).toBe(Math.max(durationS, words[words.length - 1]!.end));
    const s1 = r.story.shots[1]!;
    expect(s1.caption_words[0]).toBe('Then');
    expect(s1.caption_words.at(-1)).toBe('knock');
    expect(s1.reveal_s).toHaveLength(s1.caption_words.length);
    expect(s1.reveal_s[0]).toBe(at('Then').start);
    expect([...s1.reveal_s].sort((a, b) => a - b)).toEqual(s1.reveal_s);
    expect(timedStorySchema.safeParse(r.story).success).toBe(true);
  });
  it('refuses a time the agent supplied', () => {
    const bad = story();
    (bad.shots[0] as Record<string, unknown>).start_s = 2;
    const r = alignStory(bad, words, durationS);
    expect(r.ok).toBe(false);
  });
  it('refuses coordinates and markup-shaped fields', () => {
    const bad = story();
    (bad.shots[0]!.things![0] as Record<string, unknown>).at = [10, 20];
    expect(alignStory(bad, words, durationS).ok).toBe(false);
    const html = { ...story(), html: '<div></div>' };
    expect(alignStory(html, words, durationS).ok).toBe(false);
  });
  it('reports every cue that is missing or not in the narration at once', () => {
    const bad = story();
    bad.shots[1]!.cue = 'Completely different words nobody says';
    delete (bad.shots[2] as { cue?: string }).cue;
    const r = alignStory(bad, words, durationS);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.map((p) => p.field)).toEqual(['shots.1.cue', 'shots.2.cue']);
  });
  it('refuses a shot shorter than the minimum', () => {
    const bad = story();
    bad.shots[2]!.cue = 'Nobody stood';
    bad.shots[3]!.cue = 'at the door';
    const r = alignStory(bad, words, durationS);
    expect(r.ok).toBe(false);
  });
  it('refuses an empty narration', () => {
    expect(alignStory(story(), [], 5).ok).toBe(false);
  });
});
describe('captionWord', () => {
  it('strips edge punctuation and caps the length', () => {
    expect(captionWord('"knock."')).toBe('knock');
    expect(captionWord('a'.repeat(40))).toHaveLength(24);
  });
});
