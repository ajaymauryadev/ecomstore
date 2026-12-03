import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('authorized tabs select different stores without sharing products or selection', async ({ page, storefront }) => {
  test.setTimeout(90000);
  const credentials = { email: 'tabs-owner@example.com', password: 'TabsOwner123!' };
  const primary = await storefront.seedStore('tabs-primary', credentials);
  const sibling = await storefront.seedStore('tabs-sibling');
  const { default: Organization } = await import('../../server/src/models/Organization.js');
  const { default: StoreMembership } = await import('../../server/src/models/StoreMembership.js');
  const { default: Store } = await import('../../server/src/models/Store.js');
  const org = await Organization.create({ name: 'Tabs organization', ownerUserId: primary.store.ownerId,
    primaryStoreId: primary.store._id, maxStores: 2 });
  await Store.updateMany({ _id: { $in: [primary.store._id, sibling.store._id] } },
    { $set: { organizationId: org._id, ownerId: primary.store.ownerId } });
  await StoreMembership.create([primary.store, sibling.store].map((store) => ({
    userId: primary.store.ownerId, storeId: store._id, organizationId: org._id, role: 'store_owner',
  })));
  await storefront.Product.updateOne({ _id: primary.product._id }, { name: 'Primary rice' });
  await storefront.Product.updateOne({ _id: sibling.product._id }, { name: 'Sibling rice' });

  const login = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials });
  expect(login.status()).toBe(200);
  const token = (await login.json()).data.accessToken;
  await page.goto(`${storefront.origin}/store/products`);
  await expect(page.getByText('Primary rice')).toBeVisible();
  await expect(page.getByText('Sibling rice')).toHaveCount(0);

  const other = await page.context().newPage();
  try {
    const selected = await other.request.post(`${storefront.apiOrigin}/api/v1/auth/select-store`, {
      headers: { Authorization: `Bearer ${token}` }, data: { storeId: String(sibling.store._id) },
    });
    expect(selected.status()).toBe(200);
    await other.addInitScript((storeId) => sessionStorage.setItem('smart-kirana-selected-store', storeId), String(sibling.store._id));
    await other.goto(`${storefront.origin}/store/products`);
    await expect(other.getByText('Sibling rice')).toBeVisible();
    await expect(other.getByText('Primary rice')).toHaveCount(0);
    await expect(page.getByText('Primary rice')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Primary rice')).toBeVisible();
    await other.reload();
    await expect(other.getByText('Sibling rice')).toBeVisible();
    const rotated = await other.request.patch(`${storefront.apiOrigin}/api/v1/auth/update-password`, {
      headers: { Authorization: `Bearer ${(await selected.json()).data.accessToken}` },
      data: { currentPassword: credentials.password, newPassword: 'TabsOwner456!' },
    });
    expect(rotated.status()).toBe(200);
    expect((await rotated.json()).data.store._id).toBe(String(sibling.store._id));
    await other.reload();
    await expect(other.getByText('Sibling rice')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Primary rice')).toBeVisible();
    await StoreMembership.updateOne({ userId: primary.store.ownerId, storeId: sibling.store._id },
      { $set: { isActive: false } });
    await other.reload();
    await expect(other.getByText('Sibling rice')).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Primary rice')).toBeVisible();
  } finally { await other.close(); }
});
