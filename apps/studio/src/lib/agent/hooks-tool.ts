import { tool } from 'ai';
import * as z from 'zod/v4';
import { normalizeHooks, type HookInput, type NormalizedHook, type Word, type WordWindow } from '../hooks.ts';
import type { McpRouter } from '../router/router.ts';

type Caller = Pick<McpRouter, 'call'>;

export const proposeHooksInput = z.object({
  video_id: z.string().regex(/^[0-9a-f]{16}$/),
  transcript_id: z.string().regex(/^tr_[0-9a-f]{16}$/),
  analysis_id: z.string().regex(/^sg_[0-9a-f]{16}$/).optional().describe('From analyze_signals. Adds signal charts to the card.'),
  target_duration_s: z.number().min(3).max(180).optional().describe('The length the user asked for. Omit only if they gave none (then 15 to 60 s is checked).'),
  count: z.number().int().min(1).max(10).optional().describe('How many hooks the user asked for.'),
  hooks: z
    .array(
      z.object({
        start_s: z.number().min(0),
        end_s: z.number().positive(),
        score: z.number().min(0).max(100),
        rationale: z.string().min(1).max(400).describe('One sentence on why this moment works.'),
        factors: z.record(z.string(), z.number()).optional().describe('Points per rubric factor, e.g. {"opening_line": 24, "arc": 18}.'),
      }),
    )
    .min(1)
    .max(12),
});
export type ProposeHooksInput = z.infer<typeof proposeHooksInput>;

export interface SignalChart {
  name: string;
  stepS: number;
  values: (number | null)[];
  z: number | null;
}

export type HookWithSignals = NormalizedHook & { signals: SignalChart[] };

const CHART_ORDER = ['loudness', 'speech_rate', 'scene_cuts', 'pause_density', 'face_presence', 'neural_engagement'];
const CONTEXT_S = 3;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Checks the model's hook candidates against the real transcript and returns what is actually legal: ranges moved onto word and
 * sentence boundaries, overlaps and surplus candidates dropped, lengths checked against the request. Also gathers the signal charts for the card.
 */
export async function proposeHooks(router: Caller, args: ProposeHooksInput, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const fetched = await Promise.all(
    args.hooks.map((h) =>
      router.call('media', 'get_transcript_segment', { transcript_id: args.transcript_id, start_s: Math.max(0, h.start_s - CONTEXT_S), end_s: h.end_s + CONTEXT_S }, { signal }),
    ),
  );
  const failed = fetched.find((r) => !r.ok);
  if (failed && !failed.ok) return { type: 'error', error: failed.error };
  const first = (fetched[0] as { ok: true; data: Record<string, unknown> }).data;
  const durationS = Number(first.duration_s);
  if (first.video_id !== args.video_id) {
    return { type: 'error', error: { code: 'INVALID_INPUT', message: 'That transcript belongs to a different video than video_id.', details: { fields: [{ field: 'transcript_id', reason: 'different video' }] } } };
  }
  if (!Number.isFinite(durationS) || durationS <= 0) return { type: 'error', error: { code: 'INTERNAL_ERROR', message: 'The transcript has no duration.' } };

  const windows = new Map<HookInput, WordWindow>();
  const notes: string[] = [];
  args.hooks.forEach((h, i) => {
    const d = (fetched[i] as { ok: true; data: Record<string, unknown> }).data;
    const words = (Array.isArray(d.words) ? d.words : []).filter(isObj).map((w) => ({ w: String(w.w), start: Number(w.start), end: Number(w.end) }) satisfies Word);
    if (d.truncated === true) notes.push('A range was long enough that its word list was cut off, so its end may not be aligned to a sentence.');
    windows.set(h, { words, fromStart: Math.max(0, h.start_s - CONTEXT_S) <= 0.001, toEnd: h.end_s + CONTEXT_S >= durationS });
  });

  const { kept, dropped, issues } = normalizeHooks(args.hooks, {
    durationS,
    target: args.target_duration_s,
    count: args.count,
    wordsFor: (h) => windows.get(h) ?? { words: [], fromStart: false, toEnd: false },
  });

  let withSignals: HookWithSignals[] = kept.map((k) => ({ ...k, signals: [] }));
  if (args.analysis_id && kept.length) {
    const wins = await Promise.all(kept.map((k) => router.call('media', 'get_signal_window', { analysis_id: args.analysis_id, start_s: k.startS, end_s: k.endS }, { signal })));
    withSignals = kept.map((k, i) => {
      const r = wins[i]!;
      if (!r.ok) return { ...k, signals: [] };
      const stepS = Number(r.data.series_step_s) || 1;
      const tracks = isObj(r.data.tracks) ? r.data.tracks : {};
      const signals = CHART_ORDER.filter((n) => isObj(tracks[n])).map((n): SignalChart => {
        const t = tracks[n] as Record<string, unknown>;
        return { name: n, stepS, values: (Array.isArray(t.series) ? t.series : []).map((v) => (typeof v === 'number' ? v : null)), z: typeof t.z === 'number' ? t.z : null };
      });
      return { ...k, signals };
    });
    if (wins.some((w) => !w.ok)) notes.push('Signal charts are missing for some hooks because the signal window could not be read.');
  }

  return {
    type: 'hook_candidates',
    video_id: args.video_id,
    transcript_id: args.transcript_id,
    analysis_id: args.analysis_id ?? null,
    video_duration_s: durationS,
    target_duration_s: args.target_duration_s ?? null,
    requested_count: args.count ?? null,
    hooks: withSignals,
    dropped,
    issues: [...issues, ...notes],
  };
}

/** The model needs the verdict and the numbers, not the chart data. */
export function hooksForModel(output: unknown): unknown {
  if (!isObj(output) || !Array.isArray(output.hooks)) return output;
  return { ...output, hooks: output.hooks.map((h) => (isObj(h) ? { ...h, signals: undefined } : h)) };
}

export function proposeHooksTool(router: Caller) {
  return tool({
    description:
      'Register your hook candidates for the user. Call this instead of only describing hooks in text. The Studio checks them against the real transcript: it moves each range onto whole words and sentence boundaries, drops overlapping ones and extras, ' +
      'checks each length against the requested duration, and shows the user a card with the signal charts. The result tells you what changed and what is still wrong. If it reports issues, fix the ranges and call it again with the corrected list. ' +
      'Use the video_id and transcript_id from inspect_video and transcribe_video, and analysis_id from analyze_signals.',
    inputSchema: proposeHooksInput,
    execute: async (args, { abortSignal }) => proposeHooks(router, args, abortSignal),
    toModelOutput: ({ output }) => ({ type: 'json', value: JSON.parse(JSON.stringify(hooksForModel(output))) }),
  });
}
