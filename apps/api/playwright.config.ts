import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 30000,
  globalTimeout: 90000,
  reporter: 'line',
  outputDir: '../../.local/test-results/playwright',
  preserveOutput: 'never',
  use: {
    baseURL: 'http://127.0.0.1:4178',
    browserName: 'chromium',
    headless: true,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    actionTimeout: 5000,
    navigationTimeout: 10000,
  },
});
