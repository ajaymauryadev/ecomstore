import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('workspace redesign stays readable on mobile and desktop', async ({ page, storefront }, testInfo) => {
  test.setTimeout(90000);
  const credentials = { email: 'design@example.com', password: 'DesignCheck123!' };
  await storefront.seedStore('design-check', credentials);
  expect((await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: credentials })).ok()).toBe(true);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ['products', 'dashboard', 'orders']) {
      await page.goto(storefront.origin + '/store/' + route);
      await expect(page.locator('main h1')).toBeVisible();
      if (route === 'products') await expect(page.locator('.catalog-card')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`${route}-${width}.png`), fullPage: true });
      if (route === 'products' && width === 390) {
        await page.getByRole('button', { name: 'List view', exact: true }).click();
        await expect(page.getByRole('region', { name: 'Product list' })).toContainText('100 kg');
        await page.getByRole('button', { name: 'Card view', exact: true }).click();
      }
    }
    if (width === 390) {
      await page.getByRole('button', { name: 'Open navigation' }).click();
      await expect(page.getByRole('dialog').getByRole('link', { name: 'Products', exact: true })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('navigation-390.png') });
      await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
  }
});
