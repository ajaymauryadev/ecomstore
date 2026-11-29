import { cp, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('old build waits for two tabs, then new chunks restore the active POS draft offline', async ({ page, storefront }) => {
  test.setTimeout(120_000);
  test.skip(process.env.PHASE8_REAL_UPGRADE !== 'true');
  const credentials = { email: 'transition8@example.com', password: 'Transition8Owner123!' };
  const { product } = await storefront.seedStore('transition8', credentials);
  expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials })).status()).toBe(200);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${storefront.origin}/store/pos`);
  await page.getByRole('searchbox').fill(product.name);
  await page.getByRole('button', { name: new RegExp(product.name) }).click();
  await expect(page.getByText('Bill Items (1)')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const oldNames = await page.evaluate(() => caches.keys());
  const tab = await page.context().newPage();
  await tab.goto(`${storefront.origin}/store/products`);
  await expect(tab.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();
  // The preview serves a dedicated copy. Keep old assets available as a real
  // immutable deployment does; merge the new build only after the old install.
  const transition = resolve(process.env.PHASE2_PREVIEW_DIST);
  await cp(resolve('dist'), transition, { recursive: true });
  const currentWorker = await readFile(resolve('dist/sw.js'), 'utf8');
  const newName = currentWorker.match(/const SHELL = '([^']+)'/)[1];
  expect(oldNames).not.toContain(newName);
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting)), { timeout: 30_000 }).toBe(true);
  expect(await page.evaluate(() => caches.keys())).toContain(newName);
  await expect(page.getByText('Bill Items (1)')).toBeVisible();
  await expect(tab.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
  const context = page.context();
  await tab.close(); await page.close();
  const reopened = await context.newPage();
  await reopened.goto(`${storefront.origin}/store/pos`);
  await expect.poll(() => reopened.evaluate(() => caches.keys()), { timeout: 30_000 }).toEqual([...oldNames, newName]);
  await expect(reopened.getByText('Bill Items (1)')).toBeVisible();
  await context.setOffline(true);
  for (const route of ['/store/reports', '/store/supplier-payments', '/store/sales', '/store/products']) {
    await reopened.goto(storefront.origin + route);
    await expect(reopened.locator('main h1').first()).toBeVisible();
    await expect(reopened.getByText('Something went wrong', { exact: true })).toHaveCount(0);
  }
  await reopened.goto(`${storefront.origin}/store/pos`);
  await expect(reopened.getByText('Bill Items (1)')).toBeVisible();
});
