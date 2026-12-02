/**
 * Narration timing for an Explainer_Spec. The model writes scenes with a `cue` (the words the narrator says where the scene
 * begins). This turns the cues into scene start times and word-reveal times from the transcript's word timings, so a scene
 * starts on the word that introduces it and its words appear as they are spoken. The model never supplies a time.
 */
import { checkExplainer, displayWords, explainerSchema, MIN_NARRATED_SCENE_S, type ExplainerProblem, type ExplainerSpec } from './explainer.ts';
export interface NarrationWord {
  w: string;
  start: number;
  end: number;
}
const n3 = (x: number) => Math.round(x * 1000) / 1000;
/** Lower case letters and digits only, so "Ghosts." and "ghosts" match, and "don't" and "dont" do too. */
export function normalizeWord(w: string): string {
  return w.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
}
function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j;
}
/** Same word, allowing one slip in a longer word (a transcript may hear "ghost" for "ghosts"). */
export function sameWord(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return Math.min(a.length, b.length) >= 5 && distance(a, b) <= 1;
}
const CUE_WORDS = 6;
/**
 * The index of the transcript word where `cue` begins, searching from `from`. A run of the cue's first words has to match in
 * order; the earliest run that matches at least 80 % of them wins, otherwise the best run that matches at least 60 %.
 */
export function findCue(cue: string, tw: string[], from: number): number {
  const cw = cue.trim().split(/\s+/).map(normalizeWord).filter(Boolean).slice(0, CUE_WORDS);
  if (!cw.length) return -1;
  let best = -1;
  let bestScore = 0;
  for (let i = from; i < tw.length; i++) {
    let hit = 0;
    for (let k = 0; k < cw.length; k++) if (i + k < tw.length && sameWord(cw[k]!, tw[i + k]!)) hit++;
    const score = hit / cw.length;
    if (!sameWord(cw[0]!, tw[i]!) && score < 1) continue; // a scene begins on the word that introduces it
    if (score >= 0.8) return i;
    if (score >= 0.6 && score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}
/** One time per shown word: each word takes the next matching spoken word in its scene; the rest are spread between their neighbours. */
export function revealTimes(shown: string[], spoken: NarrationWord[], start: number, end: number): number[] {
  const sp = spoken.map((w) => normalizeWord(w.w));
  const t: (number | null)[] = shown.map(() => null);
  let cur = 0;
  shown.forEach((word, k) => {
    const nw = normalizeWord(word);
    for (let j = cur; j < Math.min(sp.length, cur + 12); j++) {
      if (sameWord(nw, sp[j]!)) {
        t[k] = spoken[j]!.start;
        cur = j + 1;
        return;
      }
    }
  });
  const last = Math.max(start + 0.1, end - 0.25);
  const out: number[] = [];
  for (let k = 0; k < shown.length; k++) {
    if (t[k] !== null) {
      out.push(t[k]!);
      continue;
    }
    let a = k - 1;
    while (a >= 0 && t[a] === null) a--;
    let b = k + 1;
    while (b < shown.length && t[b] === null) b++;
    const lo = a >= 0 ? t[a]! : start + 0.1;
    const hi = b < shown.length ? t[b]! : last;
    const from = a >= 0 ? a : -1;
    const to = b < shown.length ? b : shown.length;
    out.push(lo + ((hi - lo) * (k - from)) / (to - from));
  }
  let floor = start;
  return out.map((x) => {
    const v = n3(Math.min(last, Math.max(floor, x)));
    floor = v;
    return v;
  });
}
export interface AlignedScene {
  index: number;
  cue: string | null;
  startS: number;
  matchedWord: string;
}
export type AlignResult = { ok: true; spec: ExplainerSpec; scenes: AlignedScene[]; durationS: number } | { ok: false; problems: ExplainerProblem[] };
/**
 * Fills `startS`, `revealS` and `narrationS` from the narration's word timings. Scene 0 starts at 0. Every other scene needs a
 * `cue` that is found in the transcript after the previous scene's cue. All problems are reported at once so one retry can fix them.
 */
export function alignExplainer(input: unknown, narration: NarrationWord[], durationS: number): AlignResult {
  const parsed = explainerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'spec', reason: i.message })) };
  const spec = parsed.data;
  const words = narration.filter((w) => normalizeWord(w.w)).sort((a, b) => a.start - b.start);
  if (!words.length) return { ok: false, problems: [{ field: 'transcript', reason: 'the narration has no words' }] };
  const total = n3(Math.max(durationS, words[words.length - 1]!.end));
  const tw = words.map((w) => normalizeWord(w.w));
  const problems: ExplainerProblem[] = [];
  const starts: number[] = [0];
  const idx: number[] = [0];
  const matched: string[] = [words[0]!.w];
  let from = 1;
  for (let i = 1; i < spec.scenes.length; i++) {
    const cue = spec.scenes[i]!.cue;
    if (!cue) {
      problems.push({ field: `scenes.${i}.cue`, reason: 'every scene after the first needs a cue: the words the narrator says where it begins' });
      starts.push(starts[i - 1]! + MIN_NARRATED_SCENE_S);
      idx.push(from);
      matched.push('');
      continue;
    }
    const at = findCue(cue, tw, from);
    if (at < 0) {
      problems.push({ field: `scenes.${i}.cue`, reason: `"${cue.slice(0, 60)}" was not found in the narration after the previous scene's cue. Copy the first words from the transcript, in order` });
      starts.push(starts[i - 1]! + MIN_NARRATED_SCENE_S);
      idx.push(from);
      matched.push('');
      continue;
    }
    from = at + 1;
    starts.push(n3(words[at]!.start));
    idx.push(at);
    matched.push(words[at]!.w);
  }
  if (problems.length) return { ok: false, problems };
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1]! : total;
    if (end - starts[i]! < MIN_NARRATED_SCENE_S - 1e-6) {
      problems.push({ field: `scenes.${i}`, reason: `would last ${n3(end - starts[i]!)} s (from "${matched[i]}"); a scene needs at least ${MIN_NARRATED_SCENE_S} s, so merge it with a neighbour` });
    }
  }
  if (problems.length) return { ok: false, problems };
  const scenes = spec.scenes.map((s, i) => {
    const end = i + 1 < starts.length ? starts[i + 1]! : total;
    const inside = words.filter((w) => w.start >= starts[i]! - 1e-6 && w.start < end - 1e-6);
    return { ...s, startS: starts[i]!, revealS: revealTimes(displayWords(s), inside, starts[i]!, end) } as ExplainerSpec['scenes'][number];
  });
  const aligned: ExplainerSpec = { ...spec, scenes, narrationS: total };
  const checked = checkExplainer(aligned);
  if (!checked.ok) return { ok: false, problems: checked.problems };
  return { ok: true, spec: checked.spec, durationS: checked.durationS, scenes: spec.scenes.map((s, i) => ({ index: i, cue: s.cue ?? null, startS: starts[i]!, matchedWord: matched[i]! })) };
}
