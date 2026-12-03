/**
 * The calling user's own model provider and id, for `estimate_story_cost` (design 14.17). Reads the same
 * `/api/internal/model` route eve itself uses to build the model, so the estimate always prices the model the turn is
 * actually running on. Kept out of job-steps.ts for the same reason as narration.ts: a plain tool's helper, not a
 * workflow step, so it is never pulled into the workflow bundle.
 */
import { studioUrl } from '../../src/lib/server-endpoints.ts';
import type { JobScope } from './job-steps.ts';

export interface CurrentModel {
  provider: 'anthropic' | 'openai' | 'google' | 'openai-compatible';
  model: string;
}
export type ModelInfoResult = { ok: true; info: CurrentModel } | { ok: false; error: { code: string; message: string } };

export async function currentModelInfo(scope: JobScope): Promise<ModelInfoResult> {
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const headers = { 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const res = await fetch(`${studioUrl()}/api/internal/model`, { headers, cache: 'no-store', redirect: 'error' }).catch(() => null);
  if (!res?.ok) return { ok: false, error: { code: 'LLM_NOT_CONFIGURED', message: 'No language model is set up yet, so its cost cannot be estimated.' } };
  const body = (await res.json().catch(() => null)) as { provider?: string; model?: string } | null;
  if (!body?.provider || !body.model) return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The model settings could not be read.' } };
  return { ok: true, info: { provider: body.provider as CurrentModel['provider'], model: body.model } };
}
