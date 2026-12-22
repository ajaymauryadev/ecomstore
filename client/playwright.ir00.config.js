import { defineConfig } from '@playwright/test';

// The IR-00 suite starts its own disposable MongoDB replica set and API.
// PLAYWRIGHT_CHANNEL=chrome permits installed Chrome when the pinned
// Playwright browser download is unavailable on a developer machine.
export default defineConfig({
  testDir: './e2e-isolated',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: { browserName: 'chromium',
    ...(process.env.PLAYWRIGHT_CHANNEL && { channel: process.env.PLAYWRIGHT_CHANNEL }),
    trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
