/**
 * Clip_Spec (design 14.7, Req 25): the structured, versioned description of one clip. The agent and the visual editors
 * change it only through edit ops; `applyOps` checks every result (range inside the source, caption safe zone, limits)
 * and returns the next revision or a list of problems. No HTML is ever written by hand: `toComposition` (compose.ts)
 * turns a spec into a HyperFrames project.
 */
import * as z from 'zod/v4';
export * from './brand.ts';

export const OUTPUT = { width: 1080, height: 1920, fps: 30 } as const;
/** Req 25.7: the bottom of the captions stays at least this far above the bottom edge (at 1920 px). */
export const SAFE_BOTTOM_PX = 672;
export const MIN_CLIP_S = 1;
export const MAX_CLIP_S = 180;
export const MAX_WORDS = 3000;
export const MAX_OVERLAYS = 8;

const id16 = /^[0-9a-f]{16}$/;
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour like #ffcc00');
const seconds = z.number().finite().min(0);
const hasControl = (s: string) => [...s].some((c) => {
  const code = c.charCodeAt(0);
  return code < 32 && code !== 9 && code !== 10 && code !== 13;
});
const text = (max: number) => z.string().max(max).refine((s) => !hasControl(s), 'no control characters');

export const captionStyleSchema = z
  .object({
    fontSizePx: z.number().int().min(32).max(140).default(76),
    color: hexColor.default('#ffffff'),
    highlightColor: hexColor.default('#a3ff7a'),
    strokeColor: hexColor.default('#000000'),
    uppercase: z.boolean().default(false),
    /** Distance from the bottom edge of the frame to the bottom of the caption block. */
    bottomPx: z.number().int().min(SAFE_BOTTOM_PX).max(1700).default(760),
  })
  .strict();
export type CaptionStyle = z.infer<typeof captionStyleSchema>;

export const wordSchema = z.object({ id: z.string().regex(/^w\d{1,5}$/), text: text(60).pipe(z.string().min(1)), start: seconds, end: seconds }).strict();
export const wordOverrideSchema = z.object({ text: text(60).optional(), color: hexColor.optional(), emphasis: z.boolean().optional() }).strict();
export const keyframeSchema = z
  .object({ t: seconds, x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) })
  .strict()
  .refine((k) => k.x + k.w <= 1.0001 && k.y + k.h <= 1.0001, 'the crop box must stay inside the frame');
export const overlaySchema = z
  .object({ kind: z.enum(['title', 'hook_text']), text: text(140).pipe(z.string().min(1)), startS: seconds, endS: seconds })
  .strict()
  .refine((o) => o.endS > o.startS, 'an overlay must end after it starts');

export const clipSpecSchema = z
  .object({
    v: z.literal(1),
    clipId: z.string().regex(/^cs_[0-9a-f]{16}$/),
    rev: z.number().int().min(1),
    source: z.object({ videoId: z.string().regex(id16), durationS: z.number().gt(0), width: z.number().int().gt(0), height: z.number().int().gt(0) }).strict(),
    range: z.object({ startS: seconds, endS: seconds }).strict(),
    output: z.object({ width: z.literal(OUTPUT.width), height: z.literal(OUTPUT.height), fps: z.literal(OUTPUT.fps), profile: z.enum(['default', 'x']) }).strict(),
    reframe: z.object({ mode: z.enum(['face', 'center', 'blur']), keyframes: z.array(keyframeSchema).max(600) }).strict(),
    captions: z
      .object({
        enabled: z.boolean(),
        words: z.array(wordSchema).max(MAX_WORDS),
        groupSize: z.union([z.literal(1), z.literal(2), z.literal(3)]),
        style: captionStyleSchema,
        overrides: z.record(z.string().regex(/^w\d{1,5}$/), wordOverrideSchema),
      })
      .strict(),
    overlays: z.array(overlaySchema).max(MAX_OVERLAYS),
    title: text(120).optional(),
    hookId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  })
  .strict();
export type ClipSpec = z.infer<typeof clipSpecSchema>;

export const editOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set_range'), startS: seconds, endS: seconds }).strict(),
  z.object({ op: z.literal('set_reframe_mode'), mode: z.enum(['face', 'center', 'blur']) }).strict(),
  z.object({ op: z.literal('set_reframe_keyframes'), keyframes: z.array(keyframeSchema).max(600) }).strict(),
  z.object({ op: z.literal('set_caption_style'), style: captionStyleSchema.partial() }).strict(),
  z.object({ op: z.literal('set_caption_words'), words: z.array(wordSchema).max(MAX_WORDS) }).strict(),
  z.object({ op: z.literal('set_captions_enabled'), enabled: z.boolean() }).strict(),
  z.object({ op: z.literal('set_group_size'), groupSize: z.union([z.literal(1), z.literal(2), z.literal(3)]) }).strict(),
  z.object({ op: z.literal('set_word_override'), wordId: z.string().regex(/^w\d{1,5}$/), override: wordOverrideSchema.nullable() }).strict(),
  z.object({ op: z.literal('set_overlay'), index: z.number().int().min(0).max(MAX_OVERLAYS - 1), overlay: overlaySchema }).strict(),
  z.object({ op: z.literal('remove_overlay'), index: z.number().int().min(0).max(MAX_OVERLAYS - 1) }).strict(),
  z.object({ op: z.literal('set_title'), title: text(120).nullable() }).strict(),
]);
export type EditOp = z.infer<typeof editOpSchema>;

export interface Problem {
  field: string;
  reason: string;
}
export type ApplyResult = { ok: true; spec: ClipSpec } | { ok: false; code: 'INVALID_INPUT'; problems: Problem[] };

/** Rules that span fields, which a schema alone cannot say. Every spec that leaves this package passes them. */
export function checkSpec(spec: ClipSpec): Problem[] {
  const p: Problem[] = [];
  const { startS, endS } = spec.range;
  const len = endS - startS;
  if (endS > spec.source.durationS + 1e-6) p.push({ field: 'range.endS', reason: `past the end of the video (${spec.source.durationS.toFixed(2)} s)` });
  if (len < MIN_CLIP_S || len > MAX_CLIP_S + 1e-6) p.push({ field: 'range', reason: `a clip is ${MIN_CLIP_S} to ${MAX_CLIP_S} seconds (got ${len.toFixed(2)})` });
  let last = -1;
  const ids = new Set<string>();
  for (const [i, w] of spec.captions.words.entries()) {
    if (w.end < w.start) p.push({ field: `captions.words.${i}`, reason: 'ends before it starts' });
    if (w.start + 1e-6 < last) p.push({ field: `captions.words.${i}`, reason: 'words must be in time order' });
    if (ids.has(w.id)) p.push({ field: `captions.words.${i}.id`, reason: 'duplicate word id' });
    ids.add(w.id);
    last = w.start;
  }
  for (const k of Object.keys(spec.captions.overrides)) if (!ids.has(k)) p.push({ field: `captions.overrides.${k}`, reason: 'no such word' });
  let lastT = -1;
  for (const [i, k] of spec.reframe.keyframes.entries()) {
    if (k.t < lastT) p.push({ field: `reframe.keyframes.${i}`, reason: 'keyframes must be in time order' });
    lastT = k.t;
  }
  for (const [i, o] of spec.overlays.entries()) if (o.endS > len + 1e-6) p.push({ field: `overlays.${i}`, reason: 'ends after the clip' });
  if (spec.captions.style.bottomPx < SAFE_BOTTOM_PX) p.push({ field: 'captions.style.bottomPx', reason: `captions must sit at least ${SAFE_BOTTOM_PX} px above the bottom` });
  return p;
}

function applyOne(s: ClipSpec, op: EditOp): ClipSpec {
  switch (op.op) {
    case 'set_range':
      return { ...s, range: { startS: op.startS, endS: op.endS } };
    case 'set_reframe_mode':
      return { ...s, reframe: { ...s.reframe, mode: op.mode } };
    case 'set_reframe_keyframes':
      return { ...s, reframe: { ...s.reframe, keyframes: op.keyframes } };
    case 'set_caption_style':
      return { ...s, captions: { ...s.captions, style: { ...s.captions.style, ...Object.fromEntries(Object.entries(op.style).filter(([, v]) => v !== undefined)) } } };
    case 'set_caption_words': {
      const keep = new Set(op.words.map((w) => w.id));
      return { ...s, captions: { ...s.captions, words: op.words, overrides: Object.fromEntries(Object.entries(s.captions.overrides).filter(([k]) => keep.has(k))) } };
    }
    case 'set_captions_enabled':
      return { ...s, captions: { ...s.captions, enabled: op.enabled } };
    case 'set_group_size':
      return { ...s, captions: { ...s.captions, groupSize: op.groupSize } };
    case 'set_word_override': {
      const overrides = { ...s.captions.overrides };
      if (op.override === null) delete overrides[op.wordId];
      else overrides[op.wordId] = op.override;
      return { ...s, captions: { ...s.captions, overrides } };
    }
    case 'set_overlay': {
      const overlays = [...s.overlays];
      if (op.index > overlays.length) throw new OpError(`overlays.${op.index}`, `there are only ${overlays.length} overlays`);
      overlays[op.index] = op.overlay;
      return { ...s, overlays };
    }
    case 'remove_overlay':
      if (op.index >= s.overlays.length) throw new OpError(`overlays.${op.index}`, 'no such overlay');
      return { ...s, overlays: s.overlays.filter((_, i) => i !== op.index) };
    case 'set_title': {
      const rest = { ...s };
      delete rest.title;
      return op.title === null ? rest : { ...rest, title: op.title };
    }
  }
}

class OpError extends Error {
  readonly field: string;
  readonly reason: string;
  constructor(field: string, reason: string) {
    super(reason);
    this.field = field;
    this.reason = reason;
  }
}

/**
 * Applies edit ops in order and returns the next revision. Untrusted input (from the model or the browser) goes through
 * the schemas here, so a caller can pass what it received as is. Nothing is changed when any op or the result is invalid.
 */
export function applyOps(spec: ClipSpec, ops: unknown): ApplyResult {
  const base = clipSpecSchema.safeParse(spec);
  if (!base.success) return { ok: false, code: 'INVALID_INPUT', problems: base.error.issues.map((i) => ({ field: i.path.join('.') || 'spec', reason: i.message })) };
  const parsed = z.array(editOpSchema).min(1).max(50).safeParse(ops);
  if (!parsed.success) return { ok: false, code: 'INVALID_INPUT', problems: parsed.error.issues.map((i) => ({ field: `ops.${i.path.join('.')}`, reason: i.message })) };
  let next = base.data;
  try {
    for (const op of parsed.data) next = applyOne(next, op);
  } catch (e) {
    if (e instanceof OpError) return { ok: false, code: 'INVALID_INPUT', problems: [{ field: e.field, reason: e.reason }] };
    throw e;
  }
  next = { ...next, rev: base.data.rev + 1 };
  const again = clipSpecSchema.safeParse(next);
  if (!again.success) return { ok: false, code: 'INVALID_INPUT', problems: again.error.issues.map((i) => ({ field: i.path.join('.'), reason: i.message })) };
  const problems = checkSpec(again.data);
  return problems.length ? { ok: false, code: 'INVALID_INPUT', problems } : { ok: true, spec: again.data };
}

/** A first revision for a range of a video, with words already cut to the range (times stay in source seconds). */
export function newClipSpec(input: {
  clipId: string;
  source: ClipSpec['source'];
  range: ClipSpec['range'];
  words?: { text: string; start: number; end: number }[];
  keyframes?: ClipSpec['reframe']['keyframes'];
  mode?: ClipSpec['reframe']['mode'];
  profile?: 'default' | 'x';
  hookId?: string;
}): ApplyResult {
  const words = (input.words ?? [])
    .filter((w) => w.end > input.range.startS && w.start < input.range.endS && w.text.trim())
    .slice(0, MAX_WORDS)
    .map((w, i) => ({ id: `w${i}`, text: w.text.trim().slice(0, 60), start: Math.max(w.start, input.range.startS), end: Math.min(w.end, input.range.endS) }));
  const spec = {
    v: 1 as const,
    clipId: input.clipId,
    rev: 1,
    source: input.source,
    range: input.range,
    output: { ...OUTPUT, profile: input.profile ?? 'default' },
    reframe: { mode: input.mode ?? (input.keyframes?.length ? 'face' : 'center'), keyframes: input.keyframes ?? [] },
    captions: { enabled: words.length > 0, words, groupSize: 3 as const, style: captionStyleSchema.parse({}), overrides: {} },
    overlays: [],
    ...(input.hookId ? { hookId: input.hookId } : {}),
  };
  const r = clipSpecSchema.safeParse(spec);
  if (!r.success) return { ok: false, code: 'INVALID_INPUT', problems: r.error.issues.map((i) => ({ field: i.path.join('.'), reason: i.message })) };
  const problems = checkSpec(r.data);
  return problems.length ? { ok: false, code: 'INVALID_INPUT', problems } : { ok: true, spec: r.data };
}

/** Caption groups of up to `groupSize` words, in clip time (seconds from the clip start). A group never spans a pause over 0.6 s. */
export function captionGroups(spec: ClipSpec): { start: number; end: number; words: { id: string; text: string; start: number; end: number; color?: string; emphasis?: boolean }[] }[] {
  const out: ReturnType<typeof captionGroups> = [];
  const t0 = spec.range.startS;
  let cur: ReturnType<typeof captionGroups>[number] | null = null;
  for (const w of spec.captions.words) {
    const o = spec.captions.overrides[w.id];
    const word = { id: w.id, text: o?.text ?? w.text, start: +(w.start - t0).toFixed(3), end: +(w.end - t0).toFixed(3), ...(o?.color ? { color: o.color } : {}), ...(o?.emphasis ? { emphasis: true } : {}) };
    if (!cur || cur.words.length >= spec.captions.groupSize || word.start - cur.end > 0.6) {
      cur = { start: word.start, end: word.end, words: [word] };
      out.push(cur);
    } else {
      cur.words.push(word);
      cur.end = word.end;
    }
  }
  return out;
}
