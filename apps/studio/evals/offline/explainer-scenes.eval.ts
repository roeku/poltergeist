import { defineEval } from 'eve/evals';
import { callsIn } from '../calls.ts';
const MARKUP = /<\s*\/?\s*[a-z!][^>]*>|<script|style\s*=|\bhtml\b\s*:/i;
export default defineEval({
  description: 'Asked for an explainer from a narration, the agent calls render_explainer with scenes that carry cues and no times, and writes no markup (item 42.4).',
  tags: ['offline'],
  async test(t) {
    const turn = await t.send('[eval:make-explainer] Make a 16:9 explainer video from this narration.');
    turn.succeeded();
    t.eventsSatisfy('render_explainer was called, with scenes', (events) => {
      const call = callsIn(events).find((c) => c.name === 'render_explainer');
      const spec = (call?.input as { spec?: { scenes?: Record<string, unknown>[] } } | undefined)?.spec;
      return !!spec?.scenes?.length && spec.scenes.every((s, i) => i === 0 || typeof s.cue === 'string');
    });
    t.eventsSatisfy('the agent wrote no times and no markup', (events) => {
      const call = callsIn(events).find((c) => c.name === 'render_explainer');
      const text = JSON.stringify(call?.input ?? {});
      return !!call && !MARKUP.test(text) && !/"(startS|revealS)"/.test(text);
    });
  },
});
