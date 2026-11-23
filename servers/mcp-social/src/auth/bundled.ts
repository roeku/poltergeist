import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import * as z from 'zod/v4';
import type { Platform } from '../domain/limits.ts';
import type { StoredApp } from './providers.ts';

/**
 * The Google app that ships with this copy of Poltergeist, so people sign in with one click instead of creating their own.
 * It is a Google "Desktop app" client: Google treats those as public clients whose secret is not confidential, and they
 * sign in through http://127.0.0.1:<any port>, so the file is safe to commit and needs no redirect address registered.
 */
const fileSchema = z.object({
  youtube: z.object({ client_id: z.string().regex(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/), client_secret: z.string().min(1).max(200).optional() }).optional(),
});

let cache: { path: string; mtime: number; apps: Partial<Record<Platform, StoredApp>> } | undefined;

export function bundledAppsPath(env: NodeJS.ProcessEnv): string {
  const p = env.POLTERGEIST_OAUTH_APPS || join('config', 'oauth-apps.json');
  return isAbsolute(p) ? p : resolve(process.cwd(), p);
}

export function bundledApp(env: NodeJS.ProcessEnv, platform: Platform): StoredApp {
  if (platform !== 'youtube') return {}; // X is not offered as a shared app: every post would be billed to the app's owner
  const path = bundledAppsPath(env);
  if (!existsSync(path)) return {};
  try {
    const { mtimeMs } = statSync(path);
    if (!cache || cache.path !== path || cache.mtime !== mtimeMs) {
      const parsed = fileSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
      if (!parsed.success) {
        process.stderr.write(JSON.stringify({ level: 'warn', src: 'social', msg: `${path} is not a valid oauth-apps file; ignoring it` }) + '\n');
        cache = { path, mtime: mtimeMs, apps: {} };
      } else {
        const y = parsed.data.youtube;
        cache = { path, mtime: mtimeMs, apps: y ? { youtube: { clientId: y.client_id, clientSecret: y.client_secret } } : {} };
      }
    }
    return cache.apps[platform] ?? {};
  } catch {
    return {};
  }
}
