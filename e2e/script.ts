import { FakeOpenAI, type Reply } from '../apps/studio/test/helpers.ts';

type Msg = { role: string; content?: unknown; tool_calls?: unknown[]; tool_call_id?: string };
const text = (c: unknown): string => (typeof c === 'string' ? c : JSON.stringify(c ?? ''));
let counter = 0;
const call = (name: string, args: unknown): Reply => FakeOpenAI.toolCall(name, args, `call_${++counter}`);

/**
 * A stand-in for the language model that follows the demo conversation. It decides what to do from what the conversation already holds,
 * so it does not care how many requests came before (the Settings check sends one too).
 */
export function demoModel(_n: number, body: Record<string, unknown>): Reply {
  const tools = ((body.tools as { function: { name: string } }[] | undefined) ?? []).map((t) => t.function.name);
  const messages = (body.messages as Msg[]) ?? [];
  if (tools.includes('echo') && !tools.includes('inspect_video')) return call('echo', { word: 'ping' }); // the Settings check
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const ask = text(messages[lastUser]?.content);
  const thisTurn = messages.slice(lastUser + 1).filter((m) => m.role === 'tool').length;
  const all = messages.filter((m) => m.role === 'tool').map((m) => text(m.content)).join('\n');
  const grab = (re: RegExp): string => re.exec(all)?.[1] ?? '';
  const videoId = grab(/"video_id\\?":\\?"([0-9a-f]{16})/);
  const transcriptId = grab(/(tr_[0-9a-f]{16})/);
  const analysisId = grab(/(sg_[0-9a-f]{16})/);
  const fixture = new URL('../fixtures/sample.mp4', import.meta.url).pathname;

  if (/Render hook/.test(ask)) {
    const m = /\(([\d.]+) s to ([\d.]+) s\)/.exec(ask);
    if (thisTurn === 0) return call('render_clip', { video_id: videoId, transcript_id: transcriptId, start_s: Number(m?.[1] ?? 0), end_s: Number(m?.[2] ?? 20), title: 'Why most videos are wasted' });
    return FakeOpenAI.text('Rendered. Preview it on the card, then ask for a draft.');
  }
  if (/draft for clip/i.test(ask)) {
    if (thisTurn === 0) {
      const clipId = grab(/"clip_id\\?":\\?"([^"\\]+)/);
      const clipPath = grab(/"path\\?":\\?"([^"\\]+\.mp4)/);
      return call('create_draft', { clip_id: clipId, clip_path: clipPath, platform: 'youtube', title: 'Why most videos are wasted', caption: 'Most videos are wasted. Here is why.', hashtags: ['viral'] });
    }
    return FakeOpenAI.text('The YouTube draft is on the card and waits for your approval.');
  }
  if (/s[ée]ance/i.test(ask)) {
    const steps: [string, unknown][] = [
      ['fetch_metrics', {}],
      ['compare_posts', { window_days: 7, rank_by: 'views' }],
      [
        'save_seance',
        {
          window_days: 7,
          rank_by: 'views',
          report: {
            top_finding: 'Only one post exists, so there is nothing to rank yet.',
            findings: [{ text: 'The numbers are synthetic demo data.', support: 'supported' }, { text: 'Short question openers may do better.', support: 'speculation' }],
            recommendations: [{ duration_s: 20, opening_style: 'question', reason: 'The only post opened with a question.', based_on: ['d1'] }],
            caveats: ['A sample of one cannot support a ranking.'],
          },
        },
      ],
    ];
    const step = steps[thisTurn];
    return step ? call(step[0], step[1]) : FakeOpenAI.text('The séance is on the card.');
  }
  // First turn: find hooks.
  const steps: [string, unknown][] = [
    ['inspect_video', { path: fixture }],
    ['transcribe_video', { video_id: videoId }],
    ['analyze_signals', { video_id: videoId, transcript_id: transcriptId }],
    [
      'propose_hooks',
      {
        video_id: videoId,
        transcript_id: transcriptId,
        analysis_id: analysisId,
        hooks: [{ start_s: 0, end_s: 24, score: 82, rationale: 'Opens with a question and holds one idea to the end.', factors: { opening_line: 26, arc: 18 } }],
      },
    ],
  ];
  const step = steps[thisTurn];
  return step ? call(step[0], step[1]) : FakeOpenAI.text('One strong moment. Render it from the card.');
}
