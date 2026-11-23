import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { providerList } from './agent/llm.ts';
import { repoRoot } from './paths.ts';
import { llmViewOrNull, services } from './services.ts';

/** What the setup screens need, read on the server. */
export function setupState() {
  services();
  const view = llmViewOrNull();
  const sample = join(repoRoot(), 'fixtures', 'sample.mp4');
  return { view, providers: providerList(), secretKeyMissing: view === null, samplePath: existsSync(sample) ? sample : null };
}
