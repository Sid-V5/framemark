import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  fullyParallel: true,
  workers: 2,
  use: { ...devices['Desktop Chrome'], baseURL: 'http://127.0.0.1:4173', viewport: { width: 1440, height: 1050 },
    colorScheme: 'light', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  globalSetup: './tests/server.ts',
});
