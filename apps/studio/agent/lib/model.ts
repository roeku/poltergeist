/**
 * Builds the signed-in user's own model for a turn (bring-your-own-key, Req 20.6). The settings come from the Studio's
 * internal API; the key is held in this process's memory for at most a minute and never in eve's saved session state.
 */
import type { LanguageModel } from 'ai';
import { buildModel, type ProviderId } from '../../src/lib/agent/providers.ts';
import { studioUrl } from '../../src/lib/server-endpoints.ts';

interface ModelConfig {
  provider: ProviderId;
  model: string;
  baseURL?: string;
  apiKey?: string;
  contextWindowTokens: number;
}

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; config: ModelConfig }>();

export class ModelNotReady extends Error {
  constructor(readonly code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'ModelNotReady';
  }
}

async function fetchConfig(userId: string): Promise<ModelConfig> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const res = await fetch(`${studioUrl()}/api/internal/model`, {
    headers: { 'x-poltergeist-user': userId, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    cache: 'no-store',
    redirect: 'error',
  });
  const body = (await res.json().catch(() => ({}))) as Partial<ModelConfig> & { error?: { code?: string; message?: string } };
  if (!res.ok) throw new ModelNotReady(body.error?.code ?? `HTTP_${res.status}`, body.error?.message ?? 'Add your model and key in Settings.');
  return body as ModelConfig;
}

export async function modelFor(userId: string | undefined): Promise<{ model: LanguageModel; modelContextWindowTokens: number }> {
  if (!userId) throw new ModelNotReady('UNAUTHENTICATED', 'Sign in to chat.');
  const hit = cache.get(userId);
  const config = hit && Date.now() - hit.at < TTL_MS ? hit.config : await fetchConfig(userId);
  if (!hit || hit.config !== config) cache.set(userId, { at: Date.now(), config });
  return {
    model: buildModel(config.provider, config.model, { apiKey: config.apiKey, baseURL: config.baseURL }),
    modelContextWindowTokens: config.contextWindowTokens,
  };
}
