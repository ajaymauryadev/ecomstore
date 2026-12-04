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

test('owner switches the existing workspace through My Stores and restores each store on direct navigation', async ({ page, storefront }) => {
  test.setTimeout(90000);
  const credentials = { email: 'workspace-owner@example.com', password: 'WorkspaceOwner123!' };
  const primary = await storefront.seedStore('workspace-primary', credentials);
  const sibling = await storefront.seedStore('workspace-sibling');
  const { default: Organization } = await import('../../server/src/models/Organization.js');
  const { default: StoreMembership } = await import('../../server/src/models/StoreMembership.js');
  const { default: Store } = await import('../../server/src/models/Store.js');
  const organization = await Organization.create({ name: 'Workspace organization', ownerUserId: primary.store.ownerId,
    primaryStoreId: primary.store._id, maxStores: 2 });
  await Store.updateMany({ _id: { $in: [primary.store._id, sibling.store._id] } },
    { $set: { organizationId: organization._id, ownerId: primary.store.ownerId } });
  await Store.updateOne({ _id: primary.store._id }, { name: 'Workspace primary' });
  await Store.updateOne({ _id: sibling.store._id }, { name: 'Workspace sibling' });
  await StoreMembership.create([primary.store, sibling.store].map((store) => ({
    userId: primary.store.ownerId, storeId: store._id, organizationId: organization._id, role: 'store_owner',
  })));
  await storefront.Product.updateOne({ _id: primary.product._id }, { name: 'Workspace primary rice' });
  await storefront.Product.updateOne({ _id: sibling.product._id }, { name: 'Workspace sibling rice' });

  const login = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials });
  expect(login.status()).toBe(200);
  await page.goto(`${storefront.origin}/store/my-stores`);
  await expect(page.getByRole('heading', { name: 'My Stores' })).toBeVisible();
  await expect(page.getByText('2 of 2 store slots used')).toBeVisible();
  await page.locator('article').filter({ has: page.getByRole('heading', { name: 'Workspace sibling' }) }).getByRole('button', { name: 'Open workspace' }).click();
  await page.getByRole('button', { name: 'Switch store' }).click();
  await expect(page).toHaveURL(/\/owner\/stores\/workspace-sibling\/dashboard$/);
  await expect(page.getByRole('link', { name: /Active store: Workspace sibling/ })).toBeVisible();
  await page.goto(`${storefront.origin}/store/products`);
  await expect(page.getByText('Workspace sibling rice')).toBeVisible();
  await expect(page.getByText('Workspace primary rice')).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Workspace sibling rice')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('smart-kirana-saved-data', 2);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('snapshots', 'readonly').objectStore('snapshots').getAll();
        request.onsuccess = () => resolve(request.result.some((snapshot) =>
          JSON.stringify(snapshot).includes('Workspace sibling rice')));
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  })).toBe(true);
  await page.context().setOffline(true);
  await page.reload();
  await expect(page.getByText('Workspace sibling rice')).toBeVisible();
  await expect(page.getByText('Workspace primary rice')).toHaveCount(0);
  await page.context().setOffline(false);
  await expect(page.getByText('Workspace sibling rice')).toBeVisible();
  await Store.updateOne({ _id: sibling.store._id }, { $set: { 'subscription.expiresAt': new Date(Date.now() - 60000) } });
  await page.reload();
  await expect(page.getByText(/subscription has expired/i)).toBeVisible();

  await page.goto(`${storefront.origin}/store/my-stores`);
  await expect(page.locator('article').filter({ has: page.getByRole('heading', { name: 'Workspace sibling' }) }).getByText(/^expired$/i)).toBeVisible();
  await page.locator('article').filter({ has: page.getByRole('heading', { name: 'Workspace primary' }) }).getByRole('button', { name: 'Open workspace' }).click();
  await page.getByRole('button', { name: 'Switch store' }).click();
  await expect(page.getByRole('link', { name: /Active store: Workspace primary/ })).toBeVisible();
  await page.goto(`${storefront.origin}/store/products`);
  await expect(page.getByText('Workspace primary rice')).toBeVisible();
  await expect(page.getByText('Workspace sibling rice')).toHaveCount(0);
});
