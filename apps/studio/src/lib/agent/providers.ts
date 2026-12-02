/**
 * Provider factory, with no storage or Studio dependencies, so the eve agent process can build the same models
 * (Req 2A.11: no provider-specific code outside this file).
 */
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';

export const PROVIDERS = ['anthropic', 'openai', 'google', 'openai-compatible'] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export interface ProviderInfo {
  label: string;
  /** Environment variable that overrides a key saved in the settings view (Req 2A.5). */
  envKey: string;
  needsKey: boolean;
  needsBaseURL: boolean;
  host: string;
}

export const PROVIDER_INFO: Record<ProviderId, ProviderInfo> = {
  anthropic: { label: 'Anthropic', envKey: 'ANTHROPIC_API_KEY', needsKey: true, needsBaseURL: false, host: 'api.anthropic.com' },
  openai: { label: 'OpenAI', envKey: 'OPENAI_API_KEY', needsKey: true, needsBaseURL: false, host: 'api.openai.com' },
  google: { label: 'Google (Gemini)', envKey: 'GOOGLE_GENERATIVE_AI_API_KEY', needsKey: true, needsBaseURL: false, host: 'generativelanguage.googleapis.com' },
  'openai-compatible': { label: 'OpenAI-compatible (local or custom)', envKey: 'OPENAI_COMPATIBLE_API_KEY', needsKey: false, needsBaseURL: true, host: '' },
};

export type FetchFn = typeof fetch;
const BAD_THINKING = /invalid\W{0,3}signature\W{0,3}in\W{0,3}thinking\W{0,3}block/i;
/**
 * Anthropic signs each thinking block and refuses it when the history it rides in has changed ("Invalid signature in thinking
 * block ... bound to a different conversation"): after an editor Apply message is slotted in beside a pending question, or after
 * the model or key changed. That error is permanent for the saved history, so the séance would stay dead. On exactly that 400,
 * the request is sent once more without the thinking blocks (and without the `thinking` setting, which would then demand them).
 * Nothing else is touched, and the saved history is not edited.
 */
export function withThinkingRecovery(base: FetchFn = fetch): FetchFn {
  return (async (input: Parameters<FetchFn>[0], init?: Parameters<FetchFn>[1]) => {
    const res = await base(input, init);
    if (res.status !== 400 || typeof init?.body !== 'string') return res;
    const text = await res.clone().text().catch(() => '');
    if (!BAD_THINKING.test(text)) return res;
    let body: { messages?: { role?: string; content?: unknown }[]; thinking?: unknown } & Record<string, unknown>;
    try {
      body = JSON.parse(init.body);
    } catch {
      return res;
    }
    if (!Array.isArray(body.messages)) return res;
    const strip = (c: unknown) => (Array.isArray(c) ? c.filter((b) => !(b && typeof b === 'object' && ['thinking', 'redacted_thinking'].includes((b as { type?: string }).type ?? ''))) : c);
    body.messages = body.messages.map((m) => ({ ...m, content: strip(m.content) })).filter((m) => !(Array.isArray(m.content) && m.content.length === 0));
    delete body.thinking;
    return base(input, { ...init, body: JSON.stringify(body) });
  }) as FetchFn;
}

/** Builds the AI SDK model for the given settings. No provider-specific code exists outside this function (Req 2A.11). */
export function buildModel(provider: ProviderId, model: string, opts: { apiKey?: string; baseURL?: string; fetch?: FetchFn }): LanguageModel {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey: opts.apiKey, fetch: withThinkingRecovery(opts.fetch) })(model);
    case 'openai':
      return createOpenAI({ apiKey: opts.apiKey, fetch: opts.fetch })(model);
    case 'google':
      return createGoogle({ apiKey: opts.apiKey, fetch: opts.fetch })(model);
    case 'openai-compatible':
      return createOpenAICompatible({ name: 'custom', baseURL: opts.baseURL ?? '', apiKey: opts.apiKey, includeUsage: true, fetch: opts.fetch })(model);
  }
}


/** Context window to report to eve for a bring-your-own-key model it cannot look up in the AI Gateway catalog. */
export function contextWindowFor(provider: ProviderId): number {
  switch (provider) {
    case 'anthropic':
      return 200_000;
    case 'google':
      return 1_000_000;
    case 'openai':
      return 128_000;
    case 'openai-compatible':
      return 32_000;
  }
}
