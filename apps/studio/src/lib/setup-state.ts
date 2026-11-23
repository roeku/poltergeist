import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { providerList } from './agent/llm.ts';
import { repoRoot } from './paths.ts';
import { llmViewOrNull, services } from './services.ts';
import type { Viewer } from './viewer.ts';

/** What the setup screens need, read on the server. */
export async function setupState(viewer: Pick<Viewer, 'id' | 'mode'>) {
  services();
  const view = await llmViewOrNull(viewer);
  const sample = join(repoRoot(), 'fixtures', 'sample.mp4');
  return { view, providers: providerList(), secretKeyMissing: view === null, samplePath: existsSync(sample) ? sample : null };
}
