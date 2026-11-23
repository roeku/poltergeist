import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./apps/studio/src', import.meta.url)) },
  },
  test: {
    include: ['servers/**/test/**/*.test.ts', 'apps/studio/test/**/*.test.{ts,tsx}'],
    testTimeout: 30000,
  },
});
