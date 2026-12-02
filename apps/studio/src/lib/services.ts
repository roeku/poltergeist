import { ElevenLabsService } from './agent/elevenlabs-settings.ts';
import { LlmService, type LlmPublicView } from './agent/llm.ts';
import { PROVIDER_INFO, PROVIDERS } from './agent/providers.ts';
import { authConfigured } from './auth.ts';
import { UserSettings } from './store/user-settings.ts';
import type { Viewer } from './viewer.ts';
import { studioDb } from './store/db.ts';
import { SettingsStore } from './store/settings.ts';
import { isNamed } from './errors.ts';
type G = typeof globalThis & { __poltergeistLegacySettings?: SettingsStore };
/** The pre-Revision 2 SQLite settings, read once to bring the local user's model settings into Postgres. */
function legacySettings(): SettingsStore {
  const g = globalThis as G;
  return (g.__poltergeistLegacySettings ??= new SettingsStore(studioDb(), process.env));
}
/**
 * The environment the model settings may read. With sign-in on, many people share this Studio, so provider keys in the
 * server environment are ignored: everyone brings their own key (Req 20.6). Local development keeps the override (Req 2A.5).
 */
export function llmEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!authConfigured()) return env;
  const out = { ...env };
  for (const id of PROVIDERS) delete out[PROVIDER_INFO[id].envKey];
  return out;
}

/** One viewer's model settings, stored encrypted in Postgres. The local user brings its pre-Revision 2 settings along once. */
export function llmFor(viewer: Pick<Viewer, 'id' | 'mode'>): LlmService {
  const legacy = viewer.mode === 'local' ? legacySettings() : undefined;
  return new LlmService(new UserSettings(viewer.id, process.env, legacy), llmEnv());
}

/** The language-model settings as the browser may see them, or null when the secret key is missing and nothing can be read. */
export async function llmViewOrNull(viewer: Pick<Viewer, 'id' | 'mode'>): Promise<LlmPublicView | null> {
  try {
    return await llmFor(viewer).view();
  } catch (e) {
    if (isNamed(e, 'SecretKeyMissing')) return null;
    throw e;
  }
}

/** One viewer's ElevenLabs settings, stored encrypted in Postgres (design 14.17). */
export function elevenLabsFor(viewer: Pick<Viewer, 'id'>): ElevenLabsService {
  return new ElevenLabsService(new UserSettings(viewer.id, process.env));
}
