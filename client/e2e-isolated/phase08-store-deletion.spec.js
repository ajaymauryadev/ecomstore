import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('archived store shows exact impact and policy block while owner cannot preview', async ({ page, storefront }) => {
  const credentials = { email: 'phase08-admin@example.com', password: 'Phase08Admin123!' };
  const ownerCredentials = { email: 'phase08-owner@example.com', password: 'Phase08Owner123!' };
  const { store } = await storefront.seedStore('phase08-archived', ownerCredentials);
  await storefront.User.create({ ...credentials, name: 'Phase 08 Admin', role: 'super_admin' });
  await store.constructor.updateOne({ _id: store._id }, { administrativeStatus: 'archived', isActive: false });
  const adminLogin = await page.request.post(`${storefront.origin}/api/v1/auth/login`, { data: credentials });
  expect(adminLogin.status()).toBe(200);
  await page.goto(`${storefront.origin}/super-admin/stores/${store._id}`);
  const panel = page.getByRole('region', { name: 'Permanent store deletion' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText(`Exact Store ID: ${store._id}`);
  await expect(panel).toContainText('products: 1');
  await expect(panel).toContainText('permanent deletion is disabled');
  await expect(panel.getByRole('button', { name: /Permanently delete/ })).toHaveCount(0);
  const ownerLogin = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: ownerCredentials });
  expect(ownerLogin.status()).toBe(200);
  const ownerToken = (await ownerLogin.json()).data.accessToken;
  const denied = await page.request.get(`${storefront.apiOrigin}/api/v1/super-admin/stores/${store._id}/deletion-preview`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  expect(denied.status()).toBe(403);
  expect(await storefront.Product.countDocuments({ tenantId: store._id })).toBe(1);
});
