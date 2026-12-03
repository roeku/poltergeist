import { defineEval } from 'eve/evals';
import { callsIn } from '../calls.ts';
const NETWORK_OR_TIMING = /\bfetch\(|\bWebSocket\b|\bXMLHttpRequest\b|localStorage|"startS"\s*:\s*0(?!\.)|"narration_s"/;
export default defineEval({
  description: 'Asked for a story video, the agent narrates first, then draws a scene timed to the word times it was given back, writing no network calls and no time it invented itself (design 14.17).',
  tags: ['offline'],
  async test(t) {
    const turn = await t.send('[eval:make-story] Make an illustrated story video from this narration text.');
    turn.succeeded();
    t.eventsSatisfy('the cost was estimated before narrating, and narrate_story_scene ran before render_story_scene', (events) => {
      const calls = callsIn(events);
      const estimateIdx = calls.findIndex((c) => c.name === 'estimate_story_cost');
      const narrateIdx = calls.findIndex((c) => c.name === 'narrate_story_scene');
      const renderIdx = calls.findIndex((c) => c.name === 'render_story_scene');
      return estimateIdx >= 0 && estimateIdx < narrateIdx && narrateIdx >= 0 && renderIdx > narrateIdx;
    });
    t.eventsSatisfy('the cost estimate reports a narration figure, and either a model figure or a plain reason it could not estimate one', (events) => {
      const call = callsIn(events).find((c) => c.name === 'estimate_story_cost');
      const output = call?.output as { narration?: { credits?: number }; model?: { usd?: number } | null; note?: string } | undefined;
      if (typeof output?.narration?.credits !== 'number' || output.narration.credits <= 0) return false;
      if (output.model) return typeof output.model.usd === 'number' && /rough|not a quote/i.test(output.note ?? '');
      return /model/i.test(output?.note ?? ''); // no model configured in this harness: still a plain explanation, not a crash
    });
    t.eventsSatisfy('render_story_scene used the narration audio_id and word times it was given, and wrote a scene with a timeline keyed to "story"', (events) => {
      const call = callsIn(events).find((c) => c.name === 'render_story_scene');
      const input = call?.input as { audio_id?: string; words?: unknown[]; scene?: { script?: string; bodyHtml?: string } } | undefined;
      return !!input && typeof input.audio_id === 'string' && Array.isArray(input.words) && input.words.length > 0 && !!input.scene?.script?.includes("__timelines['story']");
    });
    t.eventsSatisfy('the agent wrote no network call and supplied no narration-length field itself', (events) => {
      const call = callsIn(events).find((c) => c.name === 'render_story_scene');
      const text = JSON.stringify(call?.input ?? {});
      return !!call && !NETWORK_OR_TIMING.test(text);
    });
  },
});
