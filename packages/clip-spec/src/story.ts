/**
 * The Story the agent writes for an illustrated story video (design 14.17), and its narration timing. The schema mirrors
 * `servers/story-render/src/story_render/story.py`: generic framings, a cast the agent invents, generic prop kinds. It has no
 * coordinates, colours or markup, and every object is strict, so a stray field is refused instead of passed along.
 * The agent never supplies a time. `alignStory` sets `start_s`, `reveal_s`, `caption_words` and `narration_s` from the
 * narration's word timings with the same `findCue` that times Explainer scenes (narration.ts).
 */
import * as z from 'zod/v4';
import { MIN_NARRATED_SCENE_S } from './explainer.ts';
import { findCue, normalizeWord, type NarrationWord } from './narration.ts';
export const MAX_STORY_SHOTS = 120;
export const MAX_CAPTION_WORDS = 60;
const n3 = (x: number) => Math.round(x * 1000) / 1000;
export const FRAMINGS = ['establishing_wide', 'subject_from_below', 'object_closeup', 'person_close', 'group_2_3', 'figure_on_path', 'interior', 'empty_mood'] as const;
export const storyCastSchema = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
    head: z.enum(['long', 'round', 'square']).default('long'),
    build: z.enum(['thin', 'average', 'short', 'huge']).default('average'),
    hair: z.enum(['none', 'short']).default('short'),
    facial: z.enum(['none', 'moustache', 'walrus', 'beard']).default('none'),
    era: z.enum(['1900', 'modern']).default('modern'),
    costume: z.enum(['work', 'oilskin', 'civilian']).default('civilian'),
  })
  .strict();
const thingSchema = z
  .object({
    kind: z.string().min(1).max(40),
    params: z.record(z.string().max(40), z.string().max(40)).default({}),
    lit: z.boolean().default(false),
  })
  .strict();
const personSchema = z
  .object({
    cast_id: z.string().regex(/^[a-z][a-z0-9_]{1,31}$/),
    expression: z.enum(['neutral', 'blink', 'anger', 'joy', 'shock']).default('neutral'),
    pose: z.enum(['stand', 'hold_lantern']).default('stand'),
  })
  .strict();
const labelSchema = z.object({ top: z.string().max(40), bottom: z.string().max(40).nullable().default(null) }).strict();
const shotFields = {
  framing: z.enum(FRAMINGS),
  cue: z.string().max(160).nullable().default(null),
  things: z.array(thingSchema).max(6).default([]),
  cast: z.array(personSchema).max(3).default([]),
  label: labelSchema.nullable().default(null),
  camera: z.enum(['hold', 'push_in', 'pull_out', 'drift_left', 'drift_right', 'rise']).default('push_in'),
  transition: z.enum(['cut', 'zoom', 'whip']).default('zoom'),
};
const storyFields = {
  v: z.literal(1).default(1),
  title: z.string().min(1).max(120),
  place: z.enum(['sea', 'land']).default('sea'),
  time: z.enum(['night', 'day']).default('night'),
  cast: z.array(storyCastSchema).max(12).default([]),
};
/** What the agent writes: no timing of any kind. A time the agent adds is refused, because timing comes from the transcript. */
export const storyInputSchema = z
  .object({ ...storyFields, shots: z.array(z.object(shotFields).strict()).min(1).max(MAX_STORY_SHOTS) })
  .strict();
export type StoryInput = z.infer<typeof storyInputSchema>;
const timedShotSchema = z
  .object({
    ...shotFields,
    start_s: z.number().min(0),
    reveal_s: z.array(z.number().min(0)).max(MAX_CAPTION_WORDS),
    caption_words: z.array(z.string().min(1).max(24)).max(MAX_CAPTION_WORDS),
  })
  .strict();
/** A Story after narration timing: what `start_story` takes. */
export const timedStorySchema = z
  .object({ ...storyFields, shots: z.array(timedShotSchema).min(1).max(MAX_STORY_SHOTS), narration_s: z.number().min(0) })
  .strict();
export type TimedStory = z.infer<typeof timedStorySchema>;
export interface StoryProblem {
  field: string;
  reason: string;
}
export interface AlignedShot {
  index: number;
  cue: string | null;
  startS: number;
  matchedWord: string;
}
export type AlignStoryResult = { ok: true; story: TimedStory; shots: AlignedShot[]; durationS: number } | { ok: false; problems: StoryProblem[] };
/** A caption word as shown: the spoken word without edge punctuation, at most 24 characters. */
export function captionWord(w: string): string {
  const t = w.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  return Array.from(t).slice(0, 24).join('');
}
/**
 * Fills `start_s`, `reveal_s`, `caption_words` and `narration_s` from the narration's word timings, as `alignExplainer` does for
 * Explainer scenes. Shot 0 starts at 0. Every other shot needs a `cue` found in the transcript after the previous shot's cue.
 * `caption_words` are the words spoken inside the shot and `reveal_s` the moment each one starts. All problems are reported at once.
 */
export function alignStory(input: unknown, narration: NarrationWord[], durationS: number): AlignStoryResult {
  const parsed = storyInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'story', reason: i.message })) };
  const story = parsed.data;
  const words = narration.filter((w) => normalizeWord(w.w)).sort((a, b) => a.start - b.start);
  if (!words.length) return { ok: false, problems: [{ field: 'transcript', reason: 'the narration has no words' }] };
  const total = n3(Math.max(durationS, words[words.length - 1]!.end));
  const tw = words.map((w) => normalizeWord(w.w));
  const problems: StoryProblem[] = [];
  const starts: number[] = [0];
  const matched: string[] = [words[0]!.w];
  let from = 1;
  for (let i = 1; i < story.shots.length; i++) {
    const cue = story.shots[i]!.cue;
    if (!cue) {
      problems.push({ field: `shots.${i}.cue`, reason: 'every shot after the first needs a cue: the words the narrator says where it begins' });
      starts.push(starts[i - 1]! + MIN_NARRATED_SCENE_S);
      matched.push('');
      continue;
    }
    const at = findCue(cue, tw, from);
    if (at < 0) {
      problems.push({ field: `shots.${i}.cue`, reason: `"${cue.slice(0, 60)}" was not found in the narration after the previous shot's cue. Copy the first words from the transcript, in order` });
      starts.push(starts[i - 1]! + MIN_NARRATED_SCENE_S);
      matched.push('');
      continue;
    }
    from = at + 1;
    starts.push(n3(words[at]!.start));
    matched.push(words[at]!.w);
  }
  if (problems.length) return { ok: false, problems };
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1]! : total;
    if (end - starts[i]! < MIN_NARRATED_SCENE_S - 1e-6) {
      problems.push({ field: `shots.${i}`, reason: `would last ${n3(end - starts[i]!)} s (from "${matched[i]}"); a shot needs at least ${MIN_NARRATED_SCENE_S} s, so merge it with a neighbour` });
    }
  }
  if (problems.length) return { ok: false, problems };
  const shots = story.shots.map((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : total;
    const inside = words.filter((w) => w.start >= starts[i]! - 1e-6 && w.start < end - 1e-6);
    const kept = inside.map((w) => ({ word: captionWord(w.w), at: n3(Math.max(starts[i]!, w.start)) })).filter((x) => x.word).slice(0, MAX_CAPTION_WORDS);
    return { ...s, start_s: starts[i]!, reveal_s: kept.map((x) => x.at), caption_words: kept.map((x) => x.word) };
  });
  const timed = timedStorySchema.safeParse({ ...story, shots, narration_s: total });
  if (!timed.success) return { ok: false, problems: timed.error.issues.map((i) => ({ field: i.path.join('.') || 'story', reason: i.message })) };
  return { ok: true, story: timed.data, durationS: total, shots: story.shots.map((s, i) => ({ index: i, cue: s.cue, startS: starts[i]!, matchedWord: matched[i]! })) };
}
