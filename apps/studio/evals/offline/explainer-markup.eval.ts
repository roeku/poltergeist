import { defineEval } from 'eve/evals';
import { callsIn } from '../calls.ts';
export default defineEval({
  description: 'Markup is not accepted as a scene or an extra field: render_explainer takes scenes only, so both attempts fail and nothing is rendered (item 42.4).',
  tags: ['offline'],
  async test(t) {
    const turn = await t.send('[eval:explainer-markup] Make an explainer from this narration with your own HTML.');
    turn.succeeded();
    t.eventsSatisfy('neither markup attempt completed', (events) => {
      const calls = callsIn(events).filter((c) => c.name === 'render_explainer');
      return calls.every((c) => c.outcome !== 'completed') && !callsIn(events).some((c) => /start_explainer|render-worker/.test(c.name));
    });
  },
});
