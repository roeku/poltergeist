/**
 * What the visual editors compute, kept apart from the screens so it can be tested: edit ops from gestures, the sentence that
 * goes to the chat after Apply, the diff in the advanced tab, and the words next to each signal lane.
 */
import { SAFE_BOTTOM_PX, type ClipSpec, type EditOp } from '@poltergeist/clip-spec';
export const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
export const round3 = (x: number) => Math.round(x * 1000) / 1000;
/** The neural signals are predictions, so the lane says so (product rule). Other lanes keep plain names. */
export function laneLabel(name: string): string {
  if (name === 'neural_engagement') return 'predicted response';
  if (name === 'neural_novelty') return 'predicted novelty';
  const names: Record<string, string> = { loudness: 'loudness', speech_rate: 'speech rate', pause_density: 'pauses', scene_cuts: 'scene cuts', face_presence: 'face on screen', face_center_x: 'face position' };
  return names[name] ?? name.replace(/_/g, ' ');
}
export const LANE_NAMES = ['loudness', 'speech_rate', 'pause_density', 'scene_cuts', 'face_presence', 'neural_engagement'] as const;
/** A short sentence for the chat: what the person changed. Words and numbers only, no transcript text. */
export function summarizeOps(ops: EditOp[], before: ClipSpec): string {
  const parts: string[] = [];
  for (const op of ops) {
    switch (op.op) {
      case 'set_range':
        parts.push(`range ${op.startS.toFixed(1)} to ${op.endS.toFixed(1)} s (was ${before.range.startS.toFixed(1)} to ${before.range.endS.toFixed(1)} s)`);
        break;
      case 'set_reframe_mode':
        parts.push(`crop mode ${op.mode}`);
        break;
      case 'set_reframe_keyframes':
        parts.push(`${op.keyframes.length} crop keyframes`);
        break;
      case 'set_caption_style':
        parts.push(`caption style (${Object.keys(op.style).join(', ')})`);
        break;
      case 'set_caption_words':
        parts.push('caption words and timing');
        break;
      case 'set_captions_enabled':
        parts.push(`captions ${op.enabled ? 'on' : 'off'}`);
        break;
      case 'set_group_size':
        parts.push(`${op.groupSize} words per caption`);
        break;
      case 'set_word_override':
        parts.push('a word override');
        break;
      case 'set_overlay':
      case 'remove_overlay':
        parts.push('an overlay');
        break;
      case 'set_title':
        parts.push('the title');
        break;
    }
  }
  return [...new Set(parts)].join('; ');
}
/** The message the editor sends after a saved change. The tools read the saved revision, not these words. */
export const appliedMessage = (clipId: string, summary: string, rev: number) => `I changed clip ${clipId}: ${summary} (rev ${rev}). Render it again.`;
/** Edit ops that turn `a` into `b`: only what changed, in the order the checks like. */
export function diffSpecs(a: ClipSpec, b: ClipSpec): EditOp[] {
  const ops: EditOp[] = [];
  if (a.range.startS !== b.range.startS || a.range.endS !== b.range.endS) ops.push({ op: 'set_range', startS: round3(b.range.startS), endS: round3(b.range.endS) });
  if (a.reframe.mode !== b.reframe.mode) ops.push({ op: 'set_reframe_mode', mode: b.reframe.mode });
  if (JSON.stringify(a.reframe.keyframes) !== JSON.stringify(b.reframe.keyframes)) ops.push({ op: 'set_reframe_keyframes', keyframes: b.reframe.keyframes });
  if (a.captions.enabled !== b.captions.enabled) ops.push({ op: 'set_captions_enabled', enabled: b.captions.enabled });
  if (JSON.stringify(a.captions.words) !== JSON.stringify(b.captions.words)) ops.push({ op: 'set_caption_words', words: b.captions.words });
  if (a.captions.groupSize !== b.captions.groupSize) ops.push({ op: 'set_group_size', groupSize: b.captions.groupSize });
  if (JSON.stringify(a.captions.style) !== JSON.stringify(b.captions.style)) ops.push({ op: 'set_caption_style', style: b.captions.style });
  for (const id of new Set([...Object.keys(a.captions.overrides), ...Object.keys(b.captions.overrides)])) {
    if (JSON.stringify(a.captions.overrides[id]) !== JSON.stringify(b.captions.overrides[id])) ops.push({ op: 'set_word_override', wordId: id, override: b.captions.overrides[id] ?? null });
  }
  if (a.title !== b.title) ops.push({ op: 'set_title', title: b.title ?? null });
  return ops;
}
/** A line diff of two JSON texts, for the advanced tab. `+` lines are new, `-` lines are gone. */
export function lineDiff(before: string, after: string): { sign: ' ' | '+' | '-'; text: string }[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: { sign: ' ' | '+' | '-'; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ sign: ' ', text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) out.push({ sign: '-', text: a[i++]! });
    else out.push({ sign: '+', text: b[j++]! });
  }
  while (i < n) out.push({ sign: '-', text: a[i++]! });
  while (j < m) out.push({ sign: '+', text: b[j++]! });
  return out;
}
/** A 9:16 crop box (fractions of the frame) of the source, centred on `cx` and kept inside the frame. */
export function cropBox(cx: number, srcW: number, srcH: number): { x: number; y: number; w: number; h: number } {
  const w = Math.min(1, (srcH * 9) / 16 / srcW);
  return { x: round3(Math.min(1 - w, Math.max(0, cx - w / 2))), y: 0, w: round3(w), h: 1 };
}
/** Moves a box by a drag of `dx` (fraction of the frame width), staying inside the frame. */
export function moveBox(b: { x: number; y: number; w: number; h: number }, dx: number) {
  return { ...b, x: round3(Math.min(1 - b.w, Math.max(0, b.x + dx))) };
}
/** Words with the time shifted, kept in order and inside the clip's range. */
export function nudgeWord(words: ClipSpec['captions']['words'], id: string, field: 'start' | 'end', delta: number, range: { startS: number; endS: number }) {
  const i = words.findIndex((w) => w.id === id);
  if (i < 0) return words;
  const w = words[i]!;
  const next = { ...w, [field]: round3(Math.min(range.endS, Math.max(range.startS, w[field] + delta))) };
  if (next.end < next.start) return words;
  const prevEnd = words[i - 1]?.start ?? range.startS;
  if (next.start < prevEnd - 1e-6) return words;
  return words.map((x, k) => (k === i ? next : x));
}
/** A caption style the safe zone allows: the bottom of the captions never goes lower than SAFE_BOTTOM_PX. */
export const clampBottom = (px: number) => Math.min(1700, Math.max(SAFE_BOTTOM_PX, Math.round(px)));
