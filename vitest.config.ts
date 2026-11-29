import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./apps/studio/src', import.meta.url)) },
  },
  test: {
    include: ['servers/**/test/**/*.test.ts', 'packages/**/test/**/*.test.ts', 'apps/studio/test/**/*.test.{ts,tsx}'],
    testTimeout: 30000,
    // Several suites start real server processes in beforeAll; on a busy machine that can take well over 10 s.
    hookTimeout: 60000,
  },
});
