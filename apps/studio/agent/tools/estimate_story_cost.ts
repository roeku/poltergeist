/**
 * A rough cost estimate for a story video, before narrating or rendering anything (design 14.17): what the model's own
 * scripting work (writing the scene's SVG/canvas/GSAP code) is likely to cost, and what ElevenLabs is likely to charge
 * for the narration. Both are reference numbers from each provider's published rates, not a quote: the person's own
 * plan and any caching or volume discount are not modelled. Call this before narrate_story_scene so the person can
 * decide before anything runs; the real spend is shown afterwards for comparison.
 */
import { defineTool } from 'eve/tools';
import * as z from 'zod/v4';
import { currentModelInfo } from '../lib/model-info.ts';
import { estimateModelCost, estimateNarrationCost } from '../../src/lib/agent/pricing.ts';
import { currentUser, currentWorkspace } from '../lib/user.ts';

/** A plausible scene's bodyHtml + script, in characters, by how much visual detail the agent expects to write.
 * Converted to output tokens the same way narration text is converted to input tokens (about 4 chars/token). */
const SCENE_SIZE_CHARS = { simple: 2_000, moderate: 6_000, detailed: 15_000 } as const;

export default defineTool({
  description:
    'Estimate, before anything runs, roughly what this story scene will cost: ElevenLabs for the narration (by character count) and your own scripting work for the scene (by token count, at the configured model\'s published rate). ' +
    'Call this with the narration text you are about to speak, before calling narrate_story_scene, so you can tell the person the rough cost and let them decide before anything is generated. scene_size is your own guess at how much SVG/canvas/GSAP code the scene will need: "simple" (one or two shapes, a short timeline), "moderate" (a handful of elements, several tweens), or "detailed" (many elements, a layered scene). ' +
    'Both numbers are rough, from published list prices, not a quote: the person\'s actual plan and any discount are not modelled. Say so when you relay them. The real cost is shown after rendering, for comparison.',
  inputSchema: z.object({ narration_text: z.string().min(1).max(5000), scene_size: z.enum(['simple', 'moderate', 'detailed']).default('moderate') }).strict(),
  label: { start: () => 'Estimating the cost', complete: () => 'Cost estimated' },
  async execute(input, ctx) {
    const scope = { workspace: currentWorkspace(ctx), user: currentUser(ctx) };
    const narration = estimateNarrationCost(input.narration_text);
    const modelInfo = await currentModelInfo(scope);
    if (!modelInfo.ok) {
      return {
        type: 'story_cost_estimate',
        narration: { characters: narration.characters, credits: narration.credits, usd_low: narration.usdLow, usd_high: narration.usdHigh },
        model: null,
        note: `${modelInfo.error.message} The narration estimate above still holds; the scripting estimate needs a configured model.`,
      };
    }
    const outputTokens = Math.ceil(SCENE_SIZE_CHARS[input.scene_size] / 4);
    // The model also reads the narration text (to time the visuals against it) and the word-time list it gets back;
    // the word list roughly doubles the narration's token count (one entry per word, not per character).
    const inputText = input.narration_text + input.narration_text;
    const model = estimateModelCost(modelInfo.info.provider, modelInfo.info.model, inputText, outputTokens);
    return {
      type: 'story_cost_estimate',
      narration: { characters: narration.characters, credits: narration.credits, usd_low: narration.usdLow, usd_high: narration.usdHigh },
      model: { provider: model.provider, model: model.model, price_known: model.priceKnown, input_tokens: model.inputTokens, output_tokens: model.outputTokens, usd: model.usd },
      note: model.priceKnown
        ? 'Rough estimate from each provider\'s published list price, not a quote. The actual plan, caching and real scene size will differ.'
        : `Rough estimate: "${model.model}" is not in the price list, so a typical rate for ${model.provider} was used instead. The actual plan, caching and real scene size will differ.`,
    };
  },
});
