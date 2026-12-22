import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-isolated',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  projects: [{ name: 'chrome', use: { browserName: 'chromium', channel: 'chrome', acceptDownloads: true } }],
});
