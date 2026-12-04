import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('one customer signs in at two stores and keeps separate carts and sessions', async ({ page, storefront }) => {
  test.setTimeout(90000);
  const a = await storefront.seedStore('customer-phase06-a');
  const b = await storefront.seedStore('customer-phase06-b');
  const phone = '9876543266';
  const password = 'Customer-Phase06-123';
  const user = await storefront.User.create({ tenantId: a.store._id, role: 'customer',
    name: 'Two Store Shopper', phone, password });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  async function signIn(slug) {
    await page.goto(`${storefront.origin}/s/${slug}/auth`);
    await page.getByLabel('Mobile number').fill(phone);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(`${storefront.origin}/s/${slug}`);
  }
  await signIn(a.store.slug);
  await page.goto(`${storefront.origin}/s/${a.store.slug}/p/${a.product._id}`);
  await page.getByRole('button', { name: 'Add to Cart' }).click();
  await expect(page.getByRole('heading', { name: 'My Cart (1)' })).toBeVisible();
  await signIn(b.store.slug);
  await page.goto(`${storefront.origin}/s/${b.store.slug}/cart`);
  await expect(page.getByText('Your cart is empty')).toBeVisible();
  await page.goto(`${storefront.origin}/s/${a.store.slug}/cart`);
  await expect(page.getByRole('heading', { name: 'My Cart' })).toBeVisible();
  await expect(page.getByText('Pickup Test Rice', { exact: true })).toBeVisible();
  expect(await storefront.User.countDocuments({ phone })).toBe(1);
  expect((await storefront.User.findById(user._id)).tenantId.toString()).toBe(a.store._id.toString());
  expect(errors).toEqual([]);
});
