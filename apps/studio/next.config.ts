import { loadEnvConfig } from '@next/env';
import type { NextConfig } from 'next';
import { resolve } from 'node:path';

// The Studio runs from apps/studio, but .env.local lives at the repo root next to .kiro/ and data/.
// Next has already loaded env once for apps/studio and caches it, so a plain second call does nothing: force the reload.
loadEnvConfig(resolve(process.cwd(), process.cwd().endsWith('apps/studio') ? '../..' : '.'), process.env.NODE_ENV !== 'production', { info: () => {}, error: console.error }, true);

const nextConfig: NextConfig = {
  // The end-to-end test runs its own Studio next to a dev server that is already open, so it needs a build folder of its own.
  distDir: process.env.POLTERGEIST_DIST_DIR || '.next',
  // Native module, never bundled.
  devIndicators: { position: 'bottom-right' },
  // A sign-in response carries a one-time code in the address. Keep those requests out of the dev server's log.
  logging: { incomingRequests: { ignore: [/[?&](code|state)=/] } },
  serverExternalPackages: ['better-sqlite3'],
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'], as: '*.css' },
    },
  },
};

export default nextConfig;
