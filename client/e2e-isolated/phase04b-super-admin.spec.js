import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('SA02/SA03 organization, store controls, and scoped support mode', async ({ page, storefront }) => {
  test.setTimeout(90000);
  const credentials = { email: 'phase04b-admin@example.com', password: 'Phase04bAdmin123!' };
  const primary = await storefront.seedStore('phase04b-primary');
  const sibling = await storefront.seedStore('phase04b-sibling');
  const { default: Organization } = await import('../../server/src/models/Organization.js');
  const { default: Store } = await import('../../server/src/models/Store.js');
  const organization = await Organization.create({ name: 'Phase04B Organization', ownerUserId: primary.store.ownerId,
    primaryStoreId: primary.store._id, maxStores: 2 });
  await Store.updateMany({ _id: { $in: [primary.store._id, sibling.store._id] } },
    { $set: { organizationId: organization._id, ownerId: primary.store.ownerId } });
  await storefront.User.create({ ...credentials, name: 'Phase04B Admin', role: 'super_admin' });
  expect(await (await storefront.User.findOne({ email: credentials.email }).select('+password')).comparePassword(credentials.password)).toBe(true);
  const apiLogin = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials });
  expect(apiLogin.status(), await apiLogin.text()).toBe(200);
  await page.goto(`${storefront.origin}/login`);
  await page.getByRole('textbox', { name: 'Email Address' }).fill(credentials.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/super-admin\/dashboard/);
  await page.goto(`${storefront.origin}/super-admin/organizations`);
  await expect(page.getByRole('heading', { name: 'Owner organizations' })).toBeVisible();
  await page.getByRole('link', { name: 'Phase04B Organization' }).click();
  await expect(page.getByRole('heading', { name: 'Independent stores' })).toBeVisible();
  await page.getByLabel('Maximum stores').fill('3');
  await page.getByLabel('Allow additional-store requests').check();
  await page.getByRole('button', { name: 'Save policy' }).click();
  await expect(page.getByText('Organization quota updated')).toBeVisible();
  await page.getByRole('link', { name: /Pickup Test Kirana/ }).first().click();
  await expect(page.getByText(/Public URL:/)).toBeVisible();
  await page.getByLabel('Public storefront').click();
  await expect(page.getByText('Public storefront updated')).toBeVisible();
  await expect(page.getByLabel('Public storefront')).not.toBeChecked();
  await page.getByRole('button', { name: 'support', exact: true }).click();
  await page.getByPlaceholder('Required support reason').fill('Investigating catalog');
  await page.getByRole('button', { name: 'Enter support mode' }).click();
  await expect(page.getByText(/Support mode · Pickup Test Kirana · Read-only/)).toBeVisible();
  await page.getByRole('button', { name: 'View products' }).click();
  await expect(page.getByText(/Pickup Test Rice/)).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.getByText(/Pickup Test Rice/)).toHaveCount(0);
  await page.context().setOffline(false);
  await page.getByRole('button', { name: 'Exit support mode and revoke grant' }).click();
  await expect(page.getByRole('button', { name: 'Enter support mode' })).toBeVisible();
});
