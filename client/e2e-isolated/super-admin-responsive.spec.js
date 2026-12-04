import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('Super Admin console remains usable across phone, tablet and desktop widths', async ({ page, storefront }) => {
  test.setTimeout(120000);
  const credentials = { email: 'responsive-admin@example.com', password: 'ResponsiveAdmin123!' };
  const { store } = await storefront.seedStore('responsive-store');
  const { default: Organization } = await import('../../server/src/models/Organization.js');
  const { default: Store } = await import('../../server/src/models/Store.js');
  const organization = await Organization.create({ name: 'Responsive Organization', ownerUserId: store.ownerId,
    primaryStoreId: store._id, maxStores: 2 });
  await Store.updateOne({ _id: store._id }, { $set: { organizationId: organization._id } });
  await storefront.User.create({ ...credentials, name: 'Responsive Admin', role: 'super_admin' });

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`${storefront.origin}/login`);
  await page.getByRole('textbox', { name: 'Email Address' }).fill(credentials.email);
  await page.getByRole('textbox', { name: 'Password' }).fill(credentials.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/super-admin\/dashboard/);

  const routes = [
    ['/super-admin/dashboard', 'System Overview'],
    ['/super-admin/stores', 'All Stores'],
    ['/super-admin/organizations', 'Owner organizations'],
    [`/super-admin/organizations/${organization._id}`, 'Responsive Organization'],
    [`/super-admin/stores/${store._id}`, 'Pickup Test Kirana'],
    ['/super-admin/plans', 'Plans & Pricing'],
    ['/super-admin/audit-logs', 'System Audit Logs'],
  ];

  for (const width of [360, 768, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [route, heading] of routes) {
      await page.goto(`${storefront.origin}${route}`);
      await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
      const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(documentWidth, `${route} overflows at ${width}px`).toBeLessThanOrEqual(width + 2);
      if (process.env.SA_UI_SCREENSHOTS === '1' && (route.endsWith('/stores') || route.endsWith('/audit-logs'))) {
        await page.screenshot({ path: `../.git/sa-ui-${width}-${route.endsWith('/stores') ? 'stores' : 'audit'}.png`, fullPage: true });
      }
    }
  }

  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`${storefront.origin}/super-admin/stores`);
  await expect(page.getByRole('link', { name: /Manage/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'New Store' }).click();
  await expect(page.getByRole('dialog', { name: 'Create New Store' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Store Name' })).toBeVisible();
  await page.getByRole('button', { name: 'Close dialog' }).click();

  const menu = page.getByRole('button', { name: 'Open navigation' });
  await menu.click();
  await expect(page.getByRole('navigation', { name: 'Super admin navigation' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Close navigation' })).toHaveCount(0);
  await expect(menu).toBeFocused();

  await page.goto(`${storefront.origin}/super-admin/audit-logs`);
  await expect(page.getByLabel('From date')).toBeVisible();
  await expect(page.getByLabel('To date')).toBeVisible();
  await page.getByLabel('Action', { exact: true }).selectOption('admin_login');
  await expect(page.getByRole('button', { name: 'Clear filters' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByLabel('Action', { exact: true })).toHaveValue('');
});
