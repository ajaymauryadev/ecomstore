import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e-isolated',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'dot',
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
