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

/** Builds the AI SDK model for the given settings. No provider-specific code exists outside this function (Req 2A.11). */
export function buildModel(provider: ProviderId, model: string, opts: { apiKey?: string; baseURL?: string; fetch?: FetchFn }): LanguageModel {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey: opts.apiKey, fetch: opts.fetch })(model);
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
