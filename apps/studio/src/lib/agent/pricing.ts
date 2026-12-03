/**
 * Rough, published list-price estimates for model spend and ElevenLabs narration (for `estimate_story_cost`, design
 * 14.17). These are reference numbers, not what anyone is actually billed: a person's own plan, negotiated rate,
 * cached-token discounts and prompt-caching behaviour are not modelled. The real spend is shown afterwards from
 * `usage.recorded` (model) and from ElevenLabs's own account page (it bills in credits, not a fixed $/character rate,
 * since the $/credit depends on the person's subscription tier) — this estimate exists only to set expectations
 * before anything runs, per the product's "estimate first, reconcile with the real number after" rule.
 *
 * Prices last checked against each provider's published pricing page; a table like this goes stale as providers
 * reprice and rename models, so treat every number here as approximate and update it when it visibly drifts.
 */
import type { ProviderId } from './providers.ts';

export interface TokenPrice {
  /** USD per million input tokens, standard (non-batch, non-priority) tier. */
  inputPerMTok: number;
  /** USD per million output tokens, standard tier. */
  outputPerMTok: number;
}

/** Known model ids, by provider, at their standard published rate. Not exhaustive: a model id not listed here falls
 * back to `PROVIDER_FALLBACK`. Keep this to current, commonly-configured models; it is a rough guide, not a ledger. */
const MODEL_PRICES: Record<ProviderId, Record<string, TokenPrice>> = {
  anthropic: {
    'claude-opus-5.5': { inputPerMTok: 4, outputPerMTok: 20 },
    'claude-opus-5': { inputPerMTok: 5, outputPerMTok: 25 },
    'claude-sonnet-5.5': { inputPerMTok: 2, outputPerMTok: 10 },
    'claude-sonnet-5': { inputPerMTok: 2, outputPerMTok: 10 },
    'claude-sonnet-4.6': { inputPerMTok: 3, outputPerMTok: 15 },
    'claude-haiku-5.5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
    'claude-haiku-4.5': { inputPerMTok: 1, outputPerMTok: 5 },
    // Legacy names some settings may still carry.
    'claude-3-5-sonnet-20241022': { inputPerMTok: 3, outputPerMTok: 15 },
    'claude-3-5-haiku-20241022': { inputPerMTok: 0.8, outputPerMTok: 4 },
  },
  openai: {
    'gpt-6-sol': { inputPerMTok: 2, outputPerMTok: 10 },
    'gpt-6-luna': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
    'gpt-5.2': { inputPerMTok: 1.75, outputPerMTok: 14 },
    'gpt-5.1': { inputPerMTok: 1.25, outputPerMTok: 10 },
    'gpt-5': { inputPerMTok: 1.25, outputPerMTok: 10 },
    'gpt-5-mini': { inputPerMTok: 0.25, outputPerMTok: 2 },
    'gpt-5-nano': { inputPerMTok: 0.05, outputPerMTok: 0.4 },
    'gpt-4.1': { inputPerMTok: 2, outputPerMTok: 8 },
    'gpt-4.1-mini': { inputPerMTok: 0.4, outputPerMTok: 1.6 },
    'gpt-4o': { inputPerMTok: 2.5, outputPerMTok: 10 },
    'gpt-4o-mini': { inputPerMTok: 0.15, outputPerMTok: 0.6 },
  },
  google: {
    'gemini-4-carbon': { inputPerMTok: 4, outputPerMTok: 20 },
    'gemini-4-neon': { inputPerMTok: 3, outputPerMTok: 15 },
    'gemini-4-hydrogen': { inputPerMTok: 1.5, outputPerMTok: 7.5 },
    'gemini-2.5-pro': { inputPerMTok: 1.25, outputPerMTok: 10 },
    'gemini-2.5-flash': { inputPerMTok: 0.3, outputPerMTok: 2.5 },
    'gemini-2.5-flash-lite': { inputPerMTok: 0.1, outputPerMTok: 0.4 },
  },
  'openai-compatible': {},
};

/** A model id not in `MODEL_PRICES`, or a local/custom server, falls back to this: a mid-range guess, so the estimate
 * degrades to "roughly this much" instead of failing outright. `openai-compatible` is usually a local or free server,
 * so it falls back to free (`{0, 0}`) rather than guessing a cloud rate the person is not actually paying. */
const PROVIDER_FALLBACK: Record<ProviderId, TokenPrice> = {
  anthropic: { inputPerMTok: 3, outputPerMTok: 15 },
  openai: { inputPerMTok: 2, outputPerMTok: 8 },
  google: { inputPerMTok: 2, outputPerMTok: 10 },
  'openai-compatible': { inputPerMTok: 0, outputPerMTok: 0 },
};

export interface PriceLookup {
  price: TokenPrice;
  /** False when the exact model id was not in the table and the provider's fallback rate was used instead. */
  exact: boolean;
}

export function priceFor(provider: ProviderId, model: string): PriceLookup {
  const exact = MODEL_PRICES[provider]?.[model];
  return exact ? { price: exact, exact: true } : { price: PROVIDER_FALLBACK[provider], exact: false };
}

/** A rough token count from character count: about 4 characters per token for English prose and code, the same
 * rule of thumb OpenAI and Anthropic both publish. No tokenizer dependency; this is an estimate, not a lint. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export interface ModelCostEstimate {
  provider: ProviderId;
  model: string;
  priceKnown: boolean;
  inputTokens: number;
  outputTokens: number;
  usd: number;
}

/** A rough cost for one model call's worth of work: `inputText` is everything the model reads for this task (the
 * narration, the running conversation context it needs), `outputTokens` is a guess at how much it will write (a
 * scene's bodyHtml + script, typically a few hundred to a few thousand tokens). */
export function estimateModelCost(provider: ProviderId, model: string, inputText: string, outputTokens: number): ModelCostEstimate {
  const { price, exact } = priceFor(provider, model);
  const inputTokens = estimateTokens(inputText);
  const usd = (inputTokens * price.inputPerMTok + outputTokens * price.outputPerMTok) / 1_000_000;
  return { provider, model, priceKnown: exact, inputTokens, outputTokens, usd: Math.round(usd * 10000) / 10000 };
}

// ---------------------------------------------------------------------------------------------------------- ElevenLabs
/** Credits per character for text-to-speech through the API (design 14.17): 1 for the multilingual/v3/v4 models this
 * project uses (`generate_narration`'s default), 0.5 for the Turbo/Flash family. ElevenLabs bills 1 credit per
 * character on the website for every model; the API halves it only for the fast models. */
export const ELEVENLABS_CREDITS_PER_CHAR = 1;
/** $/1000 credits across ElevenLabs's own plans, from cheapest (Business, $0.165/1000) to the Free/Starter tier's
 * effective rate (around $0.60/1000 before any plan discount). A rough band, not one number, since the actual rate
 * depends entirely on which plan the person is on — unknowable from here. */
export const ELEVENLABS_USD_PER_1000_CREDITS = { low: 0.165, high: 0.6 } as const;

export interface NarrationCostEstimate {
  characters: number;
  credits: number;
  usdLow: number;
  usdHigh: number;
}

export function estimateNarrationCost(text: string): NarrationCostEstimate {
  const characters = text.length;
  const credits = Math.ceil(characters * ELEVENLABS_CREDITS_PER_CHAR);
  const usdLow = Math.round((credits / 1000) * ELEVENLABS_USD_PER_1000_CREDITS.low * 10000) / 10000;
  const usdHigh = Math.round((credits / 1000) * ELEVENLABS_USD_PER_1000_CREDITS.high * 10000) / 10000;
  return { characters, credits, usdLow, usdHigh };
}
