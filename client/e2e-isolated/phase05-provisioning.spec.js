import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('owner requests a store and Super Admin approves it with independent availability', async ({ page, browser, storefront }) => {
  test.setTimeout(90000);
  const owner = { email: 'phase05-owner@example.com', password: 'Phase05Owner123!' };
  const admin = { email: 'phase05-admin@example.com', password: 'Phase05Admin123!' };
  const primary = await storefront.seedStore('phase05-primary', owner);
  const { default: Organization } = await import('../../server/src/models/Organization.js');
  const { default: StoreMembership } = await import('../../server/src/models/StoreMembership.js');
  const organization = await Organization.create({ name: 'Phase05 Organization', ownerUserId: primary.store.ownerId,
    primaryStoreId: primary.store._id, maxStores: 2, mayRequestStores: true });
  await primary.store.updateOne({ organizationId: organization._id });
  await StoreMembership.create({ userId: primary.store.ownerId, storeId: primary.store._id,
    organizationId: organization._id, role: 'store_owner' });
  await storefront.User.create({ ...admin, name: 'Phase05 Admin', role: 'super_admin' });

  const ownerLogin = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: owner });
  expect(ownerLogin.status()).toBe(200);
  await page.goto(`${storefront.origin}/store/my-stores`);
  await expect(page.getByRole('heading', { name: 'Request another store' })).toBeVisible();
  await page.getByLabel('Store name').fill('Independent branch');
  await page.getByLabel('Proposed slug').fill('phase05-branch');
  await page.getByRole('button', { name: 'Submit request' }).click();
  await expect(page.getByText('Independent branch · /s/phase05-branch')).toBeVisible();

  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  const adminLogin = await adminPage.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: admin });
  expect(adminLogin.status()).toBe(200);
  await adminPage.goto(`${storefront.origin}/super-admin/organizations`);
  await expect(adminPage.getByRole('heading', { name: /Store requests · 1 pending/ })).toBeVisible();
  await adminPage.getByRole('button', { name: 'Review', exact: true }).click();
  await adminPage.getByLabel('Public storefront').uncheck();
  await adminPage.getByRole('button', { name: 'Approve' }).click();
  await expect(adminPage.getByRole('heading', { name: /Store requests · 0 pending/ })).toBeVisible();
  const publicResponse = await adminPage.request.get(`${storefront.apiOrigin}/api/v1/stores/public/phase05-branch`);
  expect(publicResponse.status()).toBe(404);
  await adminContext.close();
  await page.goto(`${storefront.origin}/store/my-stores`);
  await expect(page.getByText('2 of 2 store slots used')).toBeVisible();
  await expect(page.getByText('Independent branch · /s/phase05-branch')).toBeVisible();
});
