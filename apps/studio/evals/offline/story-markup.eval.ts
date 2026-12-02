import { defineEval } from 'eve/evals';
import { callsIn } from '../calls.ts';
export default defineEval({
  description: 'A scene that reaches the network (an iframe, a fetch call) is refused by render_story_scene itself, before anything renders; a clean retry succeeds (design 14.17).',
  tags: ['offline'],
  async test(t) {
    const turn = await t.send('[eval:story-markup] Narrate this and draw a scene for it, with your own network call.');
    turn.succeeded();
    t.eventsSatisfy('the scene with an iframe and a network call was refused as INVALID_INPUT, naming the iframe and the network call, never rendered', (events) => {
      const calls = callsIn(events).filter((c) => c.name === 'render_story_scene');
      const bad = calls.find((c) => JSON.stringify(c.input).includes('iframe'));
      const output = bad?.output as { type?: string; error?: { code?: string; details?: { fields?: { field: string; reason: string }[] } } } | undefined;
      const fields = output?.error?.details?.fields ?? [];
      return output?.type === 'error' && output.error?.code === 'INVALID_INPUT' && fields.some((f) => f.reason.includes('iframe')) && fields.some((f) => f.reason.includes('network'));
    });
    t.eventsSatisfy('the clean retry, with no disallowed content, was not refused for the same reason', (events) => {
      const calls = callsIn(events).filter((c) => c.name === 'render_story_scene');
      const clean = calls.find((c) => !JSON.stringify(c.input).includes('iframe'));
      const output = clean?.output as { type?: string; error?: { message?: string } } | undefined;
      return !!clean && output?.error?.message !== 'This story scene does not pass its checks';
    });
  },
});
