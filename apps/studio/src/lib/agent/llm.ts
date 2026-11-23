import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { redactString } from '@poltergeist/shared/redact';
import { APICallError, generateText, tool, type LanguageModel } from 'ai';
import * as z from 'zod/v4';
import type { SettingsStore } from '../store/settings.ts';
import type { Env } from '../env.ts';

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

export interface ProviderListItem {
  id: ProviderId;
  label: string;
  envKey: string;
  needsKey: boolean;
  needsBaseURL: boolean;
}

export const providerList = (): ProviderListItem[] =>
  PROVIDERS.map((id) => ({ id, label: PROVIDER_INFO[id].label, envKey: PROVIDER_INFO[id].envKey, needsKey: PROVIDER_INFO[id].needsKey, needsBaseURL: PROVIDER_INFO[id].needsBaseURL }));

/** What is saved (encrypted) in the settings table. The key is only ever read server-side. */
export interface StoredLlm {
  provider: ProviderId;
  model: string;
  baseURL?: string;
  apiKey?: string;
  verifiedAt?: string;
  toolCallingOk?: boolean;
}

export type KeySource = 'env' | 'stored' | 'none';

export interface LlmPublicView {
  provider: ProviderId | null;
  model: string;
  baseURL: string;
  keySource: KeySource;
  keyLast4: string | null;
  verifiedAt: string | null;
  toolCallingOk: boolean | null;
  ready: boolean;
  /** Plain-language statement of where transcript text goes (Req 2A.10, 16.8). */
  disclosure: string;
  /** Why chat is blocked, when it is. */
  blockedReason: LlmBlocked | null;
}

export type LlmBlocked = 'LLM_NOT_CONFIGURED' | 'LLM_NOT_VERIFIED' | 'LLM_NO_TOOL_CALLING';

export const LLM_KEY = 'llm';

export function isLoopback(baseURL: string | undefined): boolean {
  try {
    const h = new URL(baseURL ?? '').hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
  } catch {
    return false;
  }
}

export function disclosure(provider: ProviderId | null, baseURL?: string): string {
  if (!provider) return 'No language model is configured. Nothing is sent anywhere yet.';
  if (provider === 'openai-compatible') {
    if (!baseURL) return 'Transcript text and clip details will be sent to the server you configure below.';
    return isLoopback(baseURL)
      ? `Transcript text and clip details are sent to ${baseURL}, which runs on this machine. They do not leave it.`
      : `Transcript text and clip details are sent to ${new URL(baseURL).host}.`;
  }
  return `Transcript text and clip details are sent to ${PROVIDER_INFO[provider].label} (${PROVIDER_INFO[provider].host}) under your own API key.`;
}

export function effectiveKey(provider: ProviderId, stored: StoredLlm | undefined, env: Env): { key: string | undefined; source: KeySource } {
  const fromEnv = env[PROVIDER_INFO[provider].envKey];
  if (fromEnv) return { key: fromEnv, source: 'env' }; // the environment wins over a saved key
  if (stored?.provider === provider && stored.apiKey) return { key: stored.apiKey, source: 'stored' };
  return { key: undefined, source: 'none' };
}

export function publicView(stored: StoredLlm | undefined, env: Env): LlmPublicView {
  if (!stored) {
    return { provider: null, model: '', baseURL: '', keySource: 'none', keyLast4: null, verifiedAt: null, toolCallingOk: null, ready: false, disclosure: disclosure(null), blockedReason: 'LLM_NOT_CONFIGURED' };
  }
  const { key, source } = effectiveKey(stored.provider, stored, env);
  const info = PROVIDER_INFO[stored.provider];
  const hasKey = !info.needsKey || Boolean(key);
  let blocked: LlmBlocked | null = null;
  if (!stored.model || !hasKey || (info.needsBaseURL && !stored.baseURL)) blocked = 'LLM_NOT_CONFIGURED';
  else if (!stored.verifiedAt) blocked = 'LLM_NOT_VERIFIED';
  else if (stored.toolCallingOk === false) blocked = 'LLM_NO_TOOL_CALLING';
  return {
    provider: stored.provider,
    model: stored.model,
    baseURL: stored.baseURL ?? '',
    keySource: source,
    keyLast4: key ? key.slice(-4) : null,
    verifiedAt: stored.verifiedAt ?? null,
    toolCallingOk: stored.toolCallingOk ?? null,
    ready: blocked === null,
    disclosure: disclosure(stored.provider, stored.baseURL),
    blockedReason: blocked,
  };
}

export const settingsInput = z.object({
  provider: z.enum(PROVIDERS),
  model: z.string().trim().min(1, 'Enter a model id').max(200),
  baseURL: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || /^https?:\/\//i.test(v), 'Must start with http:// or https://')
    .optional(),
  /** Omit to keep the key that is already saved. */
  apiKey: z.string().trim().max(500).optional(),
});
export type SettingsInput = z.infer<typeof settingsInput>;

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

// ---- errors ---------------------------------------------------------------------------------------

export type ProviderErrorCategory = 'auth' | 'quota' | 'rate_limit' | 'model_not_found' | 'unreachable' | 'timeout' | 'tool_calling_unsupported' | 'bad_request' | 'other';

export interface CategorizedError {
  category: ProviderErrorCategory;
  message: string;
}

const MESSAGES: Record<ProviderErrorCategory, string> = {
  auth: 'The provider rejected the API key. Check that it is correct and has access to this model.',
  quota: 'The account is out of credit or over its quota. Add credit or use another key.',
  rate_limit: 'The provider is rate limiting this key. Wait a moment and try again.',
  model_not_found: 'The provider does not know this model id (or the base URL is wrong). Check the spelling.',
  unreachable: 'Could not reach the provider. Check the network connection, or that the local server is running and the base URL is right.',
  timeout: 'The provider took too long to answer.',
  tool_calling_unsupported: 'This model does not support tool calling, which Poltergeist needs to run clips, drafts and séances. Choose a model that does.',
  bad_request: 'The provider rejected the request.',
  other: 'The provider returned an error.',
};

function causeCode(e: unknown): string {
  let cur: unknown = e;
  for (let i = 0; i < 4 && cur && typeof cur === 'object'; i++) {
    const c = (cur as { code?: unknown }).code;
    if (typeof c === 'string') return c;
    cur = (cur as { cause?: unknown }).cause;
  }
  return '';
}

function providerMessage(e: { responseBody?: string; message: string }): string {
  let m = e.message;
  try {
    const j = JSON.parse(e.responseBody ?? '') as { error?: { message?: unknown } };
    if (typeof j.error?.message === 'string') m = j.error.message;
  } catch {
    // not JSON: the SDK's own message is all there is
  }
  return redactString(m).replace(/\s+/g, ' ').trim().slice(0, 240);
}
/** Turns a provider failure into one of a few categories with a plain-language message. Never echoes keys or response bodies. */
export function categorizeProviderError(e: unknown): CategorizedError {
  const wrap = (category: ProviderErrorCategory, extra = ''): CategorizedError => ({ category, message: extra ? `${MESSAGES[category]} ${extra}` : MESSAGES[category] });
  // A connection failure is also an APICallError, but with no HTTP status. Only a response with a status is an HTTP error.
  if (APICallError.isInstance(e) && e.statusCode !== undefined) {
    const status = e.statusCode;
    const body = `${e.responseBody ?? ''} ${e.message}`.toLowerCase();
    if (status === 401 || status === 403) return wrap('auth');
    if (status === 402 || /insufficient[_ ]quota|credit balance|billing|exceeded your current quota/.test(body)) return wrap('quota');
    if (status === 429) return wrap('rate_limit');
    // Only an explicit "tools are not supported" counts. A word like "invalid" next to "tool" is also how providers describe a broken
    // conversation or schema, and calling that "no tool support" sent people to the wrong fix.
    if (status === 400 && /(tools?|functions?|function[_ ]calling)\b[^.]{0,60}\b(not (be )?supported|unsupported|does not support|doesn't support)|(does not|doesn't) support (tools?|function)/.test(body)) return wrap('tool_calling_unsupported');
    if (status === 404) return wrap('model_not_found');
    if (status >= 500) return wrap('other', `(HTTP ${status})`);
    // The provider's own sentence, with secrets removed, is what makes a 400 fixable.
    const detail = providerMessage(e);
    return wrap('bad_request', detail ? `(HTTP ${status}: ${detail})` : `(HTTP ${status})`);
  }
  const name = e instanceof Error ? e.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return wrap('timeout');
  const code = causeCode(e);
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|EAI_AGAIN|ETIMEDOUT|UND_ERR/.test(code) || /cannot connect|fetch failed|ECONNREFUSED|ENOTFOUND|ECONNRESET/i.test(String((e as Error)?.message))) return wrap('unreachable');
  return wrap('other', redactString(e instanceof Error ? e.message : '').slice(0, 160));
}

// ---- verification ---------------------------------------------------------------------------------

export interface VerifyResult {
  ok: boolean;
  toolCallingOk: boolean;
  error?: CategorizedError;
  ms: number;
}

/** Local models can take minutes to answer the first request. Hosted ones should not. */
export function verifyTimeoutMs(provider: ProviderId, baseURL?: string): number {
  return provider === 'openai-compatible' && isLoopback(baseURL) ? 300_000 : 60_000;
}

/**
 * One request that checks the key, the model id and tool calling together. The model is asked to call a trivial tool.
 * A reply without a tool call means the model cannot be used by the agent (Req 2A.8), which is reported separately from connection errors.
 */
export async function verifyModel(model: LanguageModel, timeoutMs: number): Promise<VerifyResult> {
  const started = Date.now();
  const echo = tool({
    description: 'Echo a word back. Call this tool to prove tool calling works.',
    inputSchema: z.object({ word: z.string() }),
    execute: async ({ word }) => ({ echoed: word }),
  });
  try {
    const r = await generateText({
      model,
      tools: { echo },
      prompt: 'Call the echo tool with the word "ping". Do not answer in text.',
      maxOutputTokens: 200,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(timeoutMs),
    });
    const called = r.steps.some((s) => s.toolCalls.some((c) => c.toolName === 'echo'));
    if (!called) return { ok: false, toolCallingOk: false, error: { category: 'tool_calling_unsupported', message: MESSAGES.tool_calling_unsupported }, ms: Date.now() - started };
    return { ok: true, toolCallingOk: true, ms: Date.now() - started };
  } catch (e) {
    const error = categorizeProviderError(e);
    return { ok: false, toolCallingOk: error.category !== 'tool_calling_unsupported', error, ms: Date.now() - started };
  }
}

// ---- store-backed operations ----------------------------------------------------------------------

export class LlmNotReady extends Error {
  constructor(
    readonly code: LlmBlocked,
    message: string,
  ) {
    super(message);
    this.name = 'LlmNotReady';
  }
}

const BLOCK_MESSAGES: Record<LlmBlocked, string> = {
  LLM_NOT_CONFIGURED: 'Choose a language model and add your API key in Settings to start chatting.',
  LLM_NOT_VERIFIED: 'Your model settings have not been verified yet. Open Settings and press Save and verify.',
  LLM_NO_TOOL_CALLING: 'The selected model does not support tool calling. Pick another model in Settings.',
};

export class LlmService {
  constructor(
    private readonly store: SettingsStore,
    private readonly env: Env = process.env,
    private readonly fetchImpl?: FetchFn,
    private readonly now: () => Date = () => new Date(),
  ) {}

  view(): LlmPublicView {
    return publicView(this.store.get<StoredLlm>(LLM_KEY), this.env);
  }

  /** The model for one chat turn. Throws LlmNotReady with a code the UI maps to a prompt (Req 2A.7, 2A.8). */
  resolve(): { model: LanguageModel; provider: ProviderId; modelId: string } {
    const stored = this.store.get<StoredLlm>(LLM_KEY);
    const v = publicView(stored, this.env);
    if (!stored || v.blockedReason) {
      const code = v.blockedReason ?? 'LLM_NOT_CONFIGURED';
      throw new LlmNotReady(code, BLOCK_MESSAGES[code]);
    }
    const { key } = effectiveKey(stored.provider, stored, this.env);
    return { model: buildModel(stored.provider, stored.model, { apiKey: key, baseURL: stored.baseURL, fetch: this.fetchImpl }), provider: stored.provider, modelId: stored.model };
  }

  /** Saves the settings, then verifies them. A changed provider, model, URL or key clears any earlier verification. */
  async saveAndVerify(input: SettingsInput): Promise<{ view: LlmPublicView; verify: VerifyResult }> {
    const previous = this.store.get<StoredLlm>(LLM_KEY);
    const info = PROVIDER_INFO[input.provider];
    const baseURL = input.baseURL || (previous?.provider === input.provider ? previous.baseURL : undefined);
    const apiKey = input.apiKey || (previous?.provider === input.provider ? previous.apiKey : undefined);
    const next: StoredLlm = { provider: input.provider, model: input.model, baseURL: info.needsBaseURL ? baseURL : undefined, apiKey };
    this.store.set(LLM_KEY, next);

    const { key } = effectiveKey(next.provider, next, this.env);
    if (info.needsKey && !key) {
      const verify: VerifyResult = { ok: false, toolCallingOk: false, error: { category: 'auth', message: `No API key yet. Paste one, or set ${info.envKey}.` }, ms: 0 };
      return { view: this.view(), verify };
    }
    if (info.needsBaseURL && !next.baseURL) {
      return { view: this.view(), verify: { ok: false, toolCallingOk: false, error: { category: 'bad_request', message: 'Enter the base URL of the server, for example http://127.0.0.1:8000/v1' }, ms: 0 } };
    }
    const model = buildModel(next.provider, next.model, { apiKey: key, baseURL: next.baseURL, fetch: this.fetchImpl });
    const verify = await verifyModel(model, verifyTimeoutMs(next.provider, next.baseURL));
    // Only an answered request counts as verified. A network error leaves the settings saved but unverified.
    const answered = verify.ok || verify.error?.category === 'tool_calling_unsupported';
    this.store.set(LLM_KEY, { ...next, verifiedAt: answered ? this.now().toISOString() : undefined, toolCallingOk: answered ? verify.toolCallingOk : undefined });
    return { view: this.view(), verify };
  }

  clear(): void {
    this.store.delete(LLM_KEY);
  }

  /** Lists model ids from the provider so nobody has to remember them. Best effort. */
  /** `typedKey` is a key the person has typed but not saved yet. It is used for this one request and never stored. An environment key still wins. */
  async listModels(provider: ProviderId, baseURL?: string, typedKey?: string): Promise<{ models: string[]; error?: CategorizedError }> {
    const stored = this.store.get<StoredLlm>(LLM_KEY);
    const eff = effectiveKey(provider, stored, this.env);
    const key = eff.source === 'env' ? eff.key : typedKey || eff.key;
    const f = this.fetchImpl ?? fetch;
    try {
      let url: string;
      const headers: Record<string, string> = { accept: 'application/json' };
      switch (provider) {
        case 'anthropic':
          if (!key) return { models: [], error: { category: 'auth', message: 'Add an API key first.' } };
          url = 'https://api.anthropic.com/v1/models?limit=100';
          headers['x-api-key'] = key;
          headers['anthropic-version'] = '2023-06-01';
          break;
        case 'openai':
          if (!key) return { models: [], error: { category: 'auth', message: 'Add an API key first.' } };
          url = 'https://api.openai.com/v1/models';
          headers.authorization = `Bearer ${key}`;
          break;
        case 'google':
          if (!key) return { models: [], error: { category: 'auth', message: 'Add an API key first.' } };
          url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200';
          headers['x-goog-api-key'] = key;
          break;
        case 'openai-compatible': {
          const base = (baseURL || stored?.baseURL || '').replace(/\/+$/, '');
          if (!base) return { models: [], error: { category: 'bad_request', message: 'Enter the base URL first.' } };
          url = `${base}/models`;
          if (key) headers.authorization = `Bearer ${key}`;
          break;
        }
      }
      const res = await f(url, { headers, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        return { models: [], error: categorizeProviderError(new APICallError({ message: `HTTP ${res.status}`, url, requestBodyValues: {}, statusCode: res.status, responseBody: await res.text().catch(() => '') })) };
      }
      const body = (await res.json()) as { data?: { id?: string }[]; models?: { name?: string; supportedGenerationMethods?: string[] }[] };
      const ids =
        provider === 'google'
          ? (body.models ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent')).map((m) => (m.name ?? '').replace(/^models\//, ''))
          : (body.data ?? []).map((m) => m.id ?? '');
      return { models: ids.filter(Boolean).sort() };
    } catch (e) {
      return { models: [], error: categorizeProviderError(e) };
    }
  }
}
