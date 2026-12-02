/**
 * One user's ElevenLabs API key (design 14.17 fix list, 42.5.1), stored encrypted the same way as the LLM key
 * (`SettingsBackend`, `UserSettings`). The key never leaves the Studio except to the agent's own workflow step, which
 * passes it straight into `generate_narration` on the media server; it is never a tool argument the model sets.
 */
import type { SettingsBackend } from './llm.ts';

export const ELEVENLABS_KEY = 'elevenlabs';

export interface StoredElevenLabs {
  apiKey: string;
}

export interface ElevenLabsPublicView {
  configured: boolean;
  keyLast4: string | null;
}

function publicView(stored: StoredElevenLabs | undefined): ElevenLabsPublicView {
  return { configured: !!stored?.apiKey, keyLast4: stored?.apiKey ? stored.apiKey.slice(-4) : null };
}

export class ElevenLabsService {
  constructor(private readonly store: SettingsBackend) {}

  async view(): Promise<ElevenLabsPublicView> {
    return publicView(await this.store.get<StoredElevenLabs>(ELEVENLABS_KEY));
  }

  async save(apiKey: string): Promise<ElevenLabsPublicView> {
    const trimmed = apiKey.trim();
    if (!trimmed) throw new Error('apiKey must not be empty');
    await this.store.set(ELEVENLABS_KEY, { apiKey: trimmed });
    return this.view();
  }

  async clear(): Promise<void> {
    await this.store.delete(ELEVENLABS_KEY);
  }

  /** The key for the agent's workflow step only. Never exposed to the browser or the model. Null when not configured. */
  async resolveKey(): Promise<string | null> {
    const stored = await this.store.get<StoredElevenLabs>(ELEVENLABS_KEY);
    return stored?.apiKey ?? null;
  }
}
