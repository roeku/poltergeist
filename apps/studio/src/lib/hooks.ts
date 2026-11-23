/**
 * Mechanical rules for hook candidates (Req 6.2 to 6.7). The model proposes time ranges and scores; this code decides whether they are
 * legal and fixes the ones it can: ranges are moved onto word boundaries, preferably sentence boundaries, and overlapping or surplus
 * candidates are dropped. Nothing here trusts the model's arithmetic.
 */

export interface Word {
  w: string;
  start: number;
  end: number;
}

export interface HookInput {
  start_s: number;
  end_s: number;
  score: number;
  rationale: string;
  factors?: Record<string, number>;
}

export interface NormalizedHook {
  id: string;
  startS: number;
  endS: number;
  durationS: number;
  score: number;
  rationale: string;
  openingLine: string;
  excerpt: string;
  factors: Record<string, number>;
  /** How the requested range was changed, if it was. */
  adjusted: 'none' | 'word' | 'sentence';
  requested: { startS: number; endS: number };
  issues: string[];
}

export interface DroppedHook {
  startS: number;
  endS: number;
  score: number;
  reason: string;
}

export const DEFAULT_MIN_S = 15;
export const DEFAULT_MAX_S = 60;
export const DURATION_TOLERANCE = 0.1;
export const SENTENCE_WINDOW_S = 2;
/** Whisper's word timestamps can clip the very start of a word, so cuts get a little air. */
export const LEAD_IN_S = 0.08;
export const TAIL_OUT_S = 0.15;
const MIN_CLIP_S = 1;
const OVERLAP_EPS = 0.05;

const SENTENCE_END = /[.!?…]["')\]”’]*$/;

/** Words around a candidate. `fromStart`/`toEnd` say whether the first/last word is really the first/last of the transcript, not just where the window was cut. */
export interface WordWindow {
  words: Word[];
  fromStart: boolean;
  toEnd: boolean;
}

const sentenceStartIdx = (win: WordWindow): number[] => win.words.map((_w, i) => i).filter((i) => (i === 0 ? win.fromStart : SENTENCE_END.test(win.words[i - 1]!.w)));
const sentenceEndIdx = (win: WordWindow): number[] => win.words.map((_w, i) => i).filter((i) => (i === win.words.length - 1 ? win.toEnd : SENTENCE_END.test(win.words[i]!.w)));

function nearest(idx: number[], dist: (i: number) => number, within: number): number | undefined {
  let best: number | undefined;
  let bestD = Infinity;
  for (const i of idx) {
    const d = dist(i);
    if (d <= within && d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

export interface Snap {
  /** With a little air before and after the speech. This is what gets rendered. */
  startS: number;
  endS: number;
  /** The speech itself, first word start to last word end. Overlap is judged on this. */
  coreStart: number;
  coreEnd: number;
  kind: 'none' | 'word' | 'sentence';
}

/**
 * Moves a range onto word boundaries. With `preferSentences` it goes to a sentence start/end instead when one is within 2 seconds,
 * so a clip does not begin or end mid-sentence. Returns null when there are no words to anchor to.
 */
export function snapRange(win: WordWindow, start: number, end: number, durationS: number, preferSentences: boolean): Snap | null {
  const words = win.words;
  if (words.length === 0) return null;
  let first = words.findIndex((x) => x.end > start + 1e-6);
  let last = -1;
  for (let i = words.length - 1; i >= 0; i--) {
    if (words[i]!.start < end - 1e-6) {
      last = i;
      break;
    }
  }
  if (first < 0 || last < 0 || last < first) return null;
  let kind: Snap['kind'] = 'word';
  if (preferSentences) {
    const s = nearest(sentenceStartIdx(win), (i) => Math.abs(words[i]!.start - start), SENTENCE_WINDOW_S);
    const e = nearest(sentenceEndIdx(win), (i) => Math.abs(words[i]!.end - end), SENTENCE_WINDOW_S);
    if (s !== undefined) first = s;
    if (e !== undefined) last = e;
    if (s !== undefined || e !== undefined) kind = 'sentence';
  }
  if (last < first) return null;
  const coreStart = words[first]!.start;
  const coreEnd = Math.min(durationS, words[last]!.end);
  const startS = Math.max(0, coreStart - LEAD_IN_S);
  const endS = Math.min(durationS, coreEnd + TAIL_OUT_S);
  if (endS - startS < MIN_CLIP_S) return null;
  const same = Math.abs(startS - start) < 0.02 && Math.abs(endS - end) < 0.02;
  return { startS: round(startS), endS: round(endS), coreStart: round(coreStart), coreEnd: round(coreEnd), kind: same ? 'none' : kind };
}

const round = (n: number) => Math.round(n * 100) / 100;

export function durationOk(durationS: number, target: number | undefined): boolean {
  if (target !== undefined) return Math.abs(durationS - target) <= target * DURATION_TOLERANCE + 1e-9;
  return durationS >= DEFAULT_MIN_S - 1e-9 && durationS <= DEFAULT_MAX_S + 1e-9;
}

function durationIssue(durationS: number, target: number | undefined): string | null {
  if (durationOk(durationS, target)) return null;
  return target !== undefined
    ? `${durationS.toFixed(1)}s is more than 10% away from the requested ${target}s (allowed ${(target * 0.9).toFixed(1)}s to ${(target * 1.1).toFixed(1)}s).`
    : `${durationS.toFixed(1)}s is outside the default ${DEFAULT_MIN_S} to ${DEFAULT_MAX_S} seconds. If the user asked for another length, pass target_duration_s.`;
}

export interface NormalizeContext {
  durationS: number;
  target?: number;
  count?: number;
  /** Words near the candidate's range, covering at least 3 seconds either side. */
  wordsFor: (h: HookInput) => WordWindow;
}

export interface NormalizeResult {
  kept: NormalizedHook[];
  dropped: DroppedHook[];
  issues: string[];
}

const textOf = (words: Word[]) => words.map((w) => w.w).join(' ');

export function normalizeHooks(inputs: HookInput[], ctx: NormalizeContext): NormalizeResult {
  const dropped: DroppedHook[] = [];
  const issues: string[] = [];
  type Cand = Omit<NormalizedHook, 'id'> & { coreStart: number; coreEnd: number };
  const cands: Cand[] = [];

  for (const h of inputs) {
    const reqStart = Math.max(0, h.start_s);
    const reqEnd = Math.min(ctx.durationS, h.end_s);
    const drop = (reason: string) => dropped.push({ startS: round(h.start_s), endS: round(h.end_s), score: h.score, reason });
    if (h.start_s >= ctx.durationS) {
      drop(`starts at ${h.start_s}s, after the end of the video (${ctx.durationS}s)`);
      continue;
    }
    if (reqEnd - reqStart < MIN_CLIP_S) {
      drop('shorter than one second');
      continue;
    }
    const win = ctx.wordsFor(h);
    const words = win.words;
    const attempts = (['sentence', 'word'] as const).map((k) => snapRange(win, reqStart, reqEnd, ctx.durationS, k === 'sentence'));
    const usable = attempts.filter((a): a is Snap => a !== null);
    let pick: Snap | null = null;
    if (usable.length) {
      // Prefer ending on a sentence, but only if that keeps the length legal. Otherwise fall back to plain word boundaries.
      pick = usable.find((a) => durationOk(a.endS - a.startS, ctx.target)) ?? usable.reduce((a, b) => (Math.abs(a.endS - a.startS - (ctx.target ?? 0)) <= Math.abs(b.endS - b.startS - (ctx.target ?? 0)) ? a : b));
    }
    const rowIssues: string[] = [];
    let startS = round(reqStart);
    let endS = round(reqEnd);
    let coreStart = startS;
    let coreEnd = endS;
    let adjusted: Cand['adjusted'] = 'none';
    if (pick) {
      startS = pick.startS;
      endS = pick.endS;
      coreStart = pick.coreStart;
      coreEnd = pick.coreEnd;
      adjusted = pick.kind;
    } else {
      rowIssues.push('There is no speech in this range, so it could not be aligned to words.');
    }
    if (h.end_s > ctx.durationS) rowIssues.push(`The end was past the video (${ctx.durationS}s) and was shortened.`);
    const durationS = round(endS - startS);
    const di = durationIssue(durationS, ctx.target);
    if (di) rowIssues.push(di);
    if (adjusted !== 'none') rowIssues.push(`Moved to ${startS.toFixed(2)}s-${endS.toFixed(2)}s (you asked for ${reqStart.toFixed(2)}s-${reqEnd.toFixed(2)}s) so it ${adjusted === 'sentence' ? 'starts and ends on sentence boundaries' : 'starts and ends on whole words'}.`);

    // Text comes from the speech itself, not the air around it, so a neighbouring word never leaks into the opening line.
    const inRange = words.filter((w) => w.start >= coreStart - 1e-6 && w.end <= coreEnd + 1e-6);
    cands.push({
      startS,
      endS,
      coreStart,
      coreEnd,
      durationS,
      score: h.score,
      rationale: h.rationale,
      openingLine: textOf(inRange.slice(0, 14)),
      excerpt: textOf(inRange).slice(0, 220),
      factors: h.factors ?? {},
      adjusted,
      requested: { startS: round(h.start_s), endS: round(h.end_s) },
      issues: rowIssues,
    });
  }

  // Best first. A candidate that overlaps one already kept is dropped (Req 6.7).
  cands.sort((a, b) => b.score - a.score || a.startS - b.startS);
  const kept: Cand[] = [];
  for (const c of cands) {
    const clash = kept.find((k) => c.coreStart < k.coreEnd - OVERLAP_EPS && c.coreEnd > k.coreStart + OVERLAP_EPS);
    if (clash) {
      dropped.push({ startS: c.startS, endS: c.endS, score: c.score, reason: `overlaps a higher-scoring hook (${clash.startS}s to ${clash.endS}s). Clips in one batch must not overlap.` });
      continue;
    }
    kept.push(c);
  }
  trimSharedPadding(kept);
  if (ctx.count !== undefined && kept.length > ctx.count) {
    for (const c of kept.splice(ctx.count)) dropped.push({ startS: c.startS, endS: c.endS, score: c.score, reason: `only ${ctx.count} were requested` });
  }
  if (ctx.count !== undefined && kept.length < ctx.count) {
    issues.push(`Only ${kept.length} usable hook${kept.length === 1 ? '' : 's'} instead of the ${ctx.count} requested. Tell the user the video does not have enough strong, non-overlapping material, or propose different ranges.`);
  }
  if (kept.some((k) => k.issues.some((i) => /away from the requested|outside the default/.test(i)))) {
    issues.push('Some hooks have a length problem. Adjust their ranges and call propose_hooks again, or tell the user why a length could not be met.');
  }
  return { kept: kept.map(({ coreStart: _a, coreEnd: _b, ...c }, i) => ({ ...c, id: `h${i + 1}` })), dropped, issues };
}

/**
 * Neighbouring sentences each get a little air, and the air can touch. Split the gap at its midpoint so the rendered ranges
 * never overlap, while each still keeps all of its own speech.
 */
function trimSharedPadding(list: { startS: number; endS: number; coreStart: number; coreEnd: number; durationS: number }[]): void {
  const byTime = [...list].sort((a, b) => a.coreStart - b.coreStart);
  for (let i = 0; i + 1 < byTime.length; i++) {
    const a = byTime[i]!;
    const b = byTime[i + 1]!;
    if (a.endS <= b.startS) continue;
    const mid = (a.coreEnd + b.coreStart) / 2;
    a.endS = round(Math.max(a.coreEnd, Math.min(a.endS, mid)));
    b.startS = round(Math.min(b.coreStart, Math.max(b.startS, mid)));
    a.durationS = round(a.endS - a.startS);
    b.durationS = round(b.endS - b.startS);
  }
}
