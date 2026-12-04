import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('canonical QR and bookmarked storefront routes keep cart, auth, history and offline navigation', async ({ page, storefront }) => {
  test.setTimeout(90000);
  const north = await storefront.seedStore('phase07-north');
  await storefront.seedStore('phase07-south');
  await storefront.seedStore('products'); // A preexisting conflicting slug keeps its /s URL.
  const base = `${storefront.origin}/store/${north.store.slug}`;
  await page.goto(base);
  await expect(page.getByText('Pickup Test Rice').first()).toBeVisible();
  await page.goto(`${base}/products`);
  await page.getByRole('link', { name: 'View Pickup Test Rice' }).first().click();
  await expect(page).toHaveURL(new RegExp(`/store/${north.store.slug}/product/${north.product._id}$`));
  await page.getByRole('button', { name: 'Add to Cart' }).click();
  await page.goto(`${base}/cart`);
  await expect(page.getByText('Pickup Test Rice', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Pickup Test Rice', { exact: true })).toBeVisible();
  await page.goto(`${storefront.origin}/store/phase07-south/cart`);
  await expect(page.getByText('Your cart is empty')).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`${base}/cart`);
  await page.goto(`${base}/auth`);
  await expect(page.getByLabel('Mobile number')).toBeVisible();
  await page.goto(`${base}/orders`);
  await expect(page).toHaveURL(/\/store\/phase07-north\/orders$/);
  await page.goto(`${storefront.origin}/s/products`);
  await expect(page.getByText('Pickup Test Rice').first()).toBeVisible();
  await page.goto(`${storefront.origin}/store/products`);
  await expect(page).not.toHaveURL(/\/store\/products\/product/);
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.context().setOffline(true);
  await page.goto(`${base}/categories`);
  await expect(page.locator('body')).toBeVisible();
  await page.context().setOffline(false);
});

test('owner slug deep links require membership and retain the protected legacy workspace', async ({ page, storefront }) => {
  test.setTimeout(90000);
  const credentials = { email: 'phase07-owner@example.com', password: 'Phase07Owner123!' };
  const owned = await storefront.seedStore('phase07-owned', credentials);
  const foreign = await storefront.seedStore('phase07-foreign');
  const { default: Organization } = await import('../../server/src/models/Organization.js');
  const { default: StoreMembership } = await import('../../server/src/models/StoreMembership.js');
  const { default: Store } = await import('../../server/src/models/Store.js');
  const organization = await Organization.create({ name: 'Phase 07 owner', ownerUserId: owned.store.ownerId,
    primaryStoreId: owned.store._id, maxStores: 1 });
  await Store.updateOne({ _id: owned.store._id }, { organizationId: organization._id });
  await StoreMembership.create({ userId: owned.store.ownerId, storeId: owned.store._id,
    organizationId: organization._id, role: 'store_owner' });
  const login = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials });
  expect(login.status()).toBe(200);
  await page.goto(`${storefront.origin}/owner/stores/${owned.store.slug}/products`);
  await expect(page.getByText('Pickup Test Rice').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('Pickup Test Rice').first()).toBeVisible();
  await page.goto(`${storefront.origin}/owner/stores/${foreign.store.slug}/products`);
  await expect(page.getByText('This store is not in your authorized stores.')).toBeVisible();
  await expect(page.getByText('Pickup Test Rice')).toHaveCount(0);
  await page.goto(`${storefront.origin}/store/products`);
  await expect(page.getByText('Pickup Test Rice').first()).toBeVisible();
  await page.goto(`${storefront.origin}/owner/stores`);
  await expect(page.getByRole('button', { name: 'Copy Link' })).toBeVisible();
  await page.getByRole('button', { name: 'QR' }).click();
  await expect(page.getByRole('img', { name: /QR link to/ })).toBeVisible();
});
