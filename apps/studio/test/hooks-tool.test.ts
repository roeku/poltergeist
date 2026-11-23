import { describe, expect, it } from 'vitest';
import { hooksForModel, proposeHooks, proposeHooksInput, proposeHooksTool } from '../src/lib/agent/hooks-tool.ts';
import type { ToolOutcome } from '../src/lib/router/normalize.ts';

const VIDEO = '0c55ed67f7fb8e64';
const TR = 'tr_3912bab31ff104e1';
const AN = 'sg_aaaaaaaaaaaaaaaa';
const DUR = 19.66;

const TEXT = 'What if I told you that most videos are wasted? Here is the truth about going viral. First the opening matters more than anything. Second keep every sentence short and punchy.';
const WORDS = (() => {
  let t = 0.2;
  return TEXT.split(' ').map((w) => {
    const o = { w, start: Math.round(t * 100) / 100, end: Math.round((t + 0.38) * 100) / 100 };
    t += 0.46;
    return o;
  });
})();

interface Call {
  server: string;
  tool: string;
  args: Record<string, unknown>;
}

function stub(over: { segment?: (args: Record<string, unknown>) => ToolOutcome; signals?: (args: Record<string, unknown>) => ToolOutcome } = {}) {
  const calls: Call[] = [];
  const router = {
    async call(server: string, tool: string, args: Record<string, unknown>): Promise<ToolOutcome> {
      calls.push({ server, tool, args });
      if (tool === 'get_transcript_segment') {
        if (over.segment) return over.segment(args);
        const s = Number(args.start_s);
        const e = Number(args.end_s);
        return { ok: true, data: { type: 'transcript_segment', video_id: VIDEO, duration_s: DUR, words: WORDS.filter((w) => w.end > s && w.start < e), truncated: false } };
      }
      if (tool === 'get_signal_window') {
        if (over.signals) return over.signals(args);
        return {
          ok: true,
          data: {
            series_step_s: 1,
            tracks: { loudness: { series: [1, 2, 3, null], z: 0.4 }, speech_rate: { series: [2, 2, 3, 3], z: -0.1 }, unknown_track: { series: [9], z: 0 } },
          },
        };
      }
      return { ok: false, error: { code: 'NOT_FOUND', message: 'no such tool' } };
    },
  };
  return { router, calls };
}

const base = { video_id: VIDEO, transcript_id: TR, analysis_id: AN };
const idx = (i: number) => WORDS[i]!;

describe('propose_hooks', () => {
  it('validates the model\'s candidates against the real transcript and returns ready-to-show hooks', async () => {
    const { router } = stub();
    const sentence2 = WORDS.findIndex((w) => w.w === 'Here');
    const out = (await proposeHooks(router, { ...base, hooks: [{ start_s: idx(sentence2).start + 0.2, end_s: idx(sentence2 + 6).end - 0.1, score: 80, rationale: 'bold claim' }] })) as {
      type: string;
      hooks: { id: string; openingLine: string; adjusted: string; signals: { name: string }[] }[];
    };
    expect(out.type).toBe('hook_candidates');
    expect(out.hooks).toHaveLength(1);
    expect(out.hooks[0]!.id).toBe('h1');
    expect(out.hooks[0]!.openingLine.startsWith('Here is the truth')).toBe(true);
    expect(out.hooks[0]!.adjusted).not.toBe('none');
  });

  it('asks the media server for the words around each range and for the signal window of each kept hook', async () => {
    const { router, calls } = stub();
    await proposeHooks(router, { ...base, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }, { start_s: 12.5, end_s: 19, score: 60, rationale: 'y' }] });
    const segs = calls.filter((c) => c.tool === 'get_transcript_segment');
    expect(segs).toHaveLength(2);
    expect(segs[0]!.args).toMatchObject({ transcript_id: TR, start_s: 2, end_s: 15 }); // 3 s of context either side
    expect(calls.filter((c) => c.tool === 'get_signal_window').every((c) => c.args.analysis_id === AN)).toBe(true);
    expect(calls.every((c) => c.server === 'media')).toBe(true);
  });

  it('turns signal windows into charts, in a fixed order, ignoring tracks it does not chart', async () => {
    const { router } = stub();
    const out = (await proposeHooks(router, { ...base, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }] })) as { hooks: { signals: { name: string; values: (number | null)[]; z: number | null; stepS: number }[] }[] };
    expect(out.hooks[0]!.signals.map((s) => s.name)).toEqual(['loudness', 'speech_rate']);
    expect(out.hooks[0]!.signals[0]).toEqual({ name: 'loudness', stepS: 1, values: [1, 2, 3, null], z: 0.4 });
  });

  it('works without an analysis and says nothing about charts', async () => {
    const { router, calls } = stub();
    const out = (await proposeHooks(router, { video_id: VIDEO, transcript_id: TR, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }] })) as { hooks: { signals: unknown[] }[] };
    expect(out.hooks[0]!.signals).toEqual([]);
    expect(calls.some((c) => c.tool === 'get_signal_window')).toBe(false);
  });

  it('keeps the hook when signals cannot be read, and mentions it', async () => {
    const { router } = stub({ signals: () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'gone' } }) });
    const out = (await proposeHooks(router, { ...base, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }] })) as { hooks: unknown[]; issues: string[] };
    expect(out.hooks).toHaveLength(1);
    expect(out.issues.join(' ')).toMatch(/Signal charts are missing/);
  });

  it('applies the requested length and count and reports what was dropped', async () => {
    const { router } = stub();
    const out = (await proposeHooks(router, {
      ...base,
      target_duration_s: 8,
      count: 1,
      hooks: [
        { start_s: 3.4, end_s: 11.4, score: 90, rationale: 'a' },
        { start_s: 6, end_s: 14, score: 60, rationale: 'overlaps a' },
      ],
    })) as { hooks: unknown[]; dropped: { reason: string }[]; target_duration_s: number; requested_count: number };
    expect(out.hooks).toHaveLength(1);
    expect(out.dropped).toHaveLength(1);
    expect(out.target_duration_s).toBe(8);
    expect(out.requested_count).toBe(1);
  });

  it('passes a media server error straight back to the model', async () => {
    const { router } = stub({ segment: () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'Unknown transcript id. Call transcribe first.', server: 'media' } }) });
    const out = (await proposeHooks(router, { ...base, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }] })) as { type: string; error: { code: string } };
    expect(out).toMatchObject({ type: 'error', error: { code: 'NOT_FOUND' } });
  });

  it('refuses a transcript that belongs to another video', async () => {
    const { router } = stub({ segment: () => ({ ok: true, data: { video_id: 'ffffffffffffffff', duration_s: DUR, words: [], truncated: false } }) });
    const out = (await proposeHooks(router, { ...base, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }] })) as { type: string; error: { code: string } };
    expect(out).toMatchObject({ type: 'error', error: { code: 'INVALID_INPUT' } });
  });

  it('treats the real start and end of the transcript as sentence boundaries', async () => {
    const { router } = stub();
    const out = (await proposeHooks(router, { ...base, hooks: [{ start_s: 0.9, end_s: 5, score: 70, rationale: 'x' }] })) as { hooks: { startS: number; openingLine: string }[] };
    expect(out.hooks[0]!.openingLine.startsWith('What if I told you')).toBe(true); // moved back to the very first word
    expect(out.hooks[0]!.startS).toBeLessThan(0.2);
  });

  it('reports a window that was cut off', async () => {
    const { router } = stub({
      segment: (a) => ({ ok: true, data: { video_id: VIDEO, duration_s: DUR, truncated: true, words: WORDS.filter((w) => w.end > Number(a.start_s) && w.start < Number(a.end_s)) } }),
    });
    const out = (await proposeHooks(router, { ...base, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }] })) as { issues: string[] };
    expect(out.issues.join(' ')).toMatch(/word list was cut off/);
  });
});

describe('the tool as the model sees it', () => {
  it('rejects malformed input before it runs', () => {
    expect(proposeHooksInput.safeParse({ ...base, hooks: [] }).success).toBe(false);
    expect(proposeHooksInput.safeParse({ ...base, hooks: [{ start_s: -1, end_s: 5, score: 50, rationale: 'x' }] }).success).toBe(false);
    expect(proposeHooksInput.safeParse({ ...base, hooks: [{ start_s: 1, end_s: 5, score: 101, rationale: 'x' }] }).success).toBe(false);
    expect(proposeHooksInput.safeParse({ ...base, video_id: 'nope', hooks: [{ start_s: 1, end_s: 5, score: 5, rationale: 'x' }] }).success).toBe(false);
    expect(proposeHooksInput.safeParse({ ...base, hooks: Array.from({ length: 13 }, () => ({ start_s: 1, end_s: 5, score: 5, rationale: 'x' })) }).success).toBe(false);
  });

  it('hides the chart data from the model but keeps it in the saved result', async () => {
    const { router } = stub();
    const t = proposeHooksTool(router);
    const output = await proposeHooks(router, { ...base, hooks: [{ start_s: 5, end_s: 12, score: 70, rationale: 'x' }] });
    expect(JSON.stringify(output)).toContain('"signals":[{');
    const forModel = await t.toModelOutput!({ toolCallId: 'x', input: { video_id: 'v', transcript_id: 't', hooks: [] }, output });
    expect(forModel.type).toBe('json');
    expect(JSON.stringify(forModel)).not.toContain('"values"');
    expect(JSON.stringify(forModel)).toContain('"openingLine"');
    expect(hooksForModel({ type: 'error' })).toEqual({ type: 'error' });
  });
});
