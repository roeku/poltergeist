/**
 * ElevenLabs narration for a story video (design 14.17): the channel's voice (from its brand kit) and the caller's own
 * API key (never a tool argument the model sets) are both read from the Studio, then `generate_narration` runs on the
 * media server. A channel with no voice set, or a user with no saved key, is a gap, never a guess.
 *
 * Kept out of job-steps.ts on purpose: everything in that module is bundled for the workflow driver, which only allows
 * `'use step'` functions to reach Node builtins (eve's workflow bundler rejects a plain function in that module that
 * transitively imports one, e.g. through `callTool`/`redact`). `narrate_story_scene` is a plain tool, not a job step —
 * the model needs the word times back in this turn, to write the scene's GSAP timeline against them — so this module
 * is never pulled into the workflow bundle at all.
 */
import { studioUrl } from '../../src/lib/server-endpoints.ts';
import { callTool } from './mcp.ts';
import type { JobScope } from './job-steps.ts';

export interface GeneratedNarration {
  audio_id: string;
  duration_s: number;
  words: { word: string; start_s: number }[];
}
export type NarrationResult = { ok: true; narration: GeneratedNarration } | { ok: false; error: { code: string; message: string; details?: unknown } };

export async function generateNarration(scope: JobScope, text: string, channelId: string | null): Promise<NarrationResult> {
  if (!channelId) return { ok: false, error: { code: 'INVALID_INPUT', message: 'This séance has no channel, so there is no voice to narrate with. Pick a channel first.' } };
  const token = process.env.POLTERGEIST_INTERNAL_TOKEN;
  const headers = { 'x-poltergeist-workspace': scope.workspace, 'x-poltergeist-user': scope.user, ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const [brandRes, keyRes] = await Promise.all([
    fetch(`${studioUrl()}/api/internal/brand?channel=${encodeURIComponent(channelId)}`, { headers, cache: 'no-store', redirect: 'error' }).catch(() => null),
    fetch(`${studioUrl()}/api/internal/elevenlabs`, { headers, cache: 'no-store', redirect: 'error' }).catch(() => null),
  ]);
  if (!brandRes?.ok) return { ok: false, error: { code: 'NOT_FOUND', message: 'This channel has no brand kit, so there is no voice set for it.' } };
  const brandBody = (await brandRes.json().catch(() => null)) as { voiceId?: string | null } | null;
  if (!brandBody?.voiceId) return { ok: false, error: { code: 'INVALID_INPUT', message: 'This channel has no ElevenLabs voice set yet. Set one in the channel\'s brand kit before narrating.' } };
  if (!keyRes?.ok) return { ok: false, error: { code: 'DEPENDENCY_MISSING', message: 'No ElevenLabs API key is saved. Add one in settings before narrating.' } };
  const keyBody = (await keyRes.json().catch(() => null)) as { apiKey?: string } | null;
  if (!keyBody?.apiKey) return { ok: false, error: { code: 'DEPENDENCY_MISSING', message: 'No ElevenLabs API key is saved. Add one in settings before narrating.' } };
  const r = await callTool('media', scope.workspace, 'generate_narration', { text, voice_id: brandBody.voiceId, api_key: keyBody.apiKey });
  if (!r.ok) return { ok: false, error: r.error };
  const data = r.data as { audio_id?: string; duration_s?: number; words?: { word: string; start_s: number }[] };
  if (!data.audio_id || data.duration_s === undefined || !Array.isArray(data.words)) return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The narration was not prepared correctly.' } };
  return { ok: true, narration: { audio_id: data.audio_id, duration_s: data.duration_s, words: data.words } };
}
