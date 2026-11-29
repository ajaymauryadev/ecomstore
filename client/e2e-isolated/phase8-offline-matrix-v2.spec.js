import { writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

const routes = {
  store_owner: ['dashboard', 'pos', 'products', 'products/new', 'categories', 'suppliers', 'purchases', 'purchases/new', 'inventory', 'inventory/low-stock', 'orders', 'orders/payment-queue', 'packing', 'packing/work', 'deliveries', 'staff-activity', 'staff', 'daily-closing', 'returns', 'udhar', 'expenses', 'salary', 'supplier-payments', 'profit-loss', 'reports', 'sales', 'coupons', 'offers', 'settings', 'notifications', 'backup', 'audit-logs'].map((path) => '/store/' + path),
  staff: ['dashboard', 'pos', 'orders', 'packing'].map((path) => '/staff/' + path),
  packer: ['/staff/dashboard', '/staff/packing'],
  delivery: ['/staff/dashboard', '/staff/deliveries'],
  super_admin: ['/super-admin/dashboard', '/super-admin/stores', '/super-admin/plans', '/super-admin/audit-logs'],
};

for (const [role, paths] of Object.entries(routes)) {
  test(`${role}: first-install and visited offline route shells retain coverage`, async ({ page, storefront }) => {
    test.setTimeout(180_000);
    test.skip(process.env.STOREFRONT_PRODUCTION !== 'true');
    const credentials = { email: `offline8-${role}@example.com`, password: 'Offline8Owner123!' };
    const { store, product } = await storefront.seedStore(`offline8-${role.replaceAll('_', '-')}`, role === 'store_owner' ? credentials : {});
    if (role !== 'store_owner') await storefront.User.create({ ...credentials, name: 'Offline Operator', role, ...(role !== 'super_admin' && { tenantId: store._id }) });
    const targets = [...paths, ...(role === 'store_owner' ? [`/store/products/${product._id}/edit`, `/store/inventory/ledger/${product._id}`] : []), ...(role === 'super_admin' ? [`/super-admin/stores/${store._id}`] : [])];
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials })).status()).toBe(200);
    const errors = [], rows = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(storefront.origin + paths[0]);
    await expect(page.locator('main h1').first()).toBeVisible();
    await expect(page.locator('main .animate-pulse, main [aria-busy="true"]')).toHaveCount(0);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.waitForTimeout(600); // persist the verified offline identity
    const visit = async (path, condition) => {
      await page.goto(storefront.origin + path);
      const main = page.locator('main');
      await expect(main.locator('h1,h2,h3').or(main.getByText(/^No orders (assigned|to pack)$/)).first()).toBeVisible();
      await expect(main.locator('[aria-label="Loading page"], [aria-label="Restoring saved view"]')).toHaveCount(0);
      await expect(page.getByText('Something went wrong', { exact: true })).toHaveCount(0);
      expect(errors).toEqual([]);
      const headings = main.locator('h1,h2,h3');
      rows.push({ path, condition, heading: await headings.count() ? await headings.first().textContent() : 'empty assigned queue', result: 'PASS' });
    };
    await page.context().setOffline(true);
    for (const path of targets) await visit(path, 'first-install; no prior business download required; unavailable data is allowed');
    await page.context().setOffline(false);
    for (const path of targets) {
      await visit(path, 'online visit');
      await expect(page.locator('main .animate-pulse, main [aria-busy="true"]')).toHaveCount(0);
    }
    // Let the existing snapshot writer finish before the offline reload pass.
    await page.waitForTimeout(600);
    await page.context().setOffline(true);
    for (const path of targets) await visit(path, 'visited offline reload');
    if (role === 'staff') {
      await page.goto(`${storefront.origin}/staff/deliveries`);
      await expect(page.getByText('Confirming access to this workspace. Connect to the internet to verify your session.')).toBeVisible();
      rows.push({ path: '/staff/deliveries', condition: 'default staff lacks delivery permission; offline access stays gated', result: 'PASS' });
    }
    await writeFile(`../docs/performance/phase8/v2-offline-${role}.json`, JSON.stringify(rows, null, 2));
  });
}
