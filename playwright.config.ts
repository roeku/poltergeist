import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 420_000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: 'http://127.0.0.1:3100', viewport: { width: 1280, height: 900 }, trace: 'retain-on-failure' },
  outputDir: 'e2e/.results',
});
