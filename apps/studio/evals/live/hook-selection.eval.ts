import { defineEval } from 'eve/evals';
import { satisfies } from 'eve/evals/expect';
import { callsIn } from '../calls.ts';
/**
 * Hook selection on the fixed sample (Req 27.3). fixtures/sample.mp4 is 19.6 s of six sentences; the strongest opening is
 * the question at 0.0 s ("What if I told you that most videos are wasted?"). Runs on the owner's own model.
 */
type Hook = { startS: number; endS: number; durationS: number; issues: string[] };
const hooksFrom = (output: unknown): Hook[] | null => {
  const o = output as { type?: string; hooks?: Hook[] } | undefined;
  return o?.type === 'hook_candidates' && Array.isArray(o.hooks) ? o.hooks : null;
};
export default defineEval({
  description: 'Finds one 8-13 s hook in the sample through propose_hooks, starting on the opening question, without rendering.',
  tags: ['live'],
  timeoutMs: 600_000,
  async test(t) {
    let turn = await t.send('Use the sample video. Find exactly 1 hook between 8 and 13 seconds long. Wait for each step to finish before you reply. Do not render it.');
    const latest = () => callsIn(turn.session.events).filter((c) => c.name === 'propose_hooks' && c.outcome === 'completed').map((c) => hooksFrom(c.output)).filter((h): h is Hook[] => h !== null).at(-1);
    for (let i = 0; i < 3 && !latest(); i++) turn = await turn.session.send('Go on: finish finding the hook.');
    const hooks = latest() ?? [];
    await t.require(hooks.length, satisfies((n: number) => n === 1, 'propose_hooks returned exactly one hook'));
    const h = hooks[0]!;
    t.check(h.durationS, satisfies((d: number) => d >= 7.2 && d <= 14.3, 'length within 10 percent of 8-13 s'));
    // "Moved to … so it starts and ends on sentence boundaries" is the tool snapping the range, not a problem.
    t.check(h.issues, satisfies((i: string[]) => i.every((x) => /^Moved to /.test(x)), 'propose_hooks reported no problems'));
    t.score(h.startS <= 0.5 ? 1 : 0).label('starts on the opening question');
    t.notCalledTool('render_clip');
  },
});
