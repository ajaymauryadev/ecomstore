import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('owner POS keeps manual billing available when live speech is unconfigured', async ({ page, storefront }) => {
  const email = 'phase04-voice@example.com', password = 'Phase04Voice123!';
  await storefront.seedStore('phase04-voice', { email, password });
  const login = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: { email, password } });
  expect(login.status()).toBe(200);
  await page.goto(`${storefront.origin}/store/pos?live=1`);
  await expect(page.locator('.pos-voice-state')).toHaveText('Voice unavailable');
  await expect(page.getByRole('button', { name: 'Start voice billing' })).toBeDisabled();
  await expect(page.getByRole('group', { name: 'Bill items' })).toBeVisible();
});
