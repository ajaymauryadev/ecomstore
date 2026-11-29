import { expect, test } from '@playwright/test';

const runtimeErrors = new WeakMap();
test.beforeEach(({ page }) => {
  const errors = [];
  runtimeErrors.set(page, errors);
  page.on('pageerror', error => errors.push(error.message));
});
test.afterEach(({ page }) => expect(runtimeErrors.get(page)).toEqual([]));

const store = { _id: 'polish-store', name: 'Test Market', slug: 'test-market', subscription: {}, settings: {} };
const product = { _id: 'product-1', name: 'Rice', brand: 'Test', categoryId: { name: 'Grains' }, variants: [{ _id: 'variant-1', name: '1 kg', unit: 'kg', stock: 10, purchasePrice: 50, retailPrice: 60 }] };

async function fixture(page) {
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    let data = [];
    const meta = { page: Number(url.searchParams.get('page') || 1), total: 1, limit: 5, totalPages: 1 };
    if (path === '/auth/refresh') data = { user: { _id: 'owner-1', name: 'Owner', role: 'store_owner', tenantId: store._id, permissions: [] }, accessToken: 'test-token', store };
    else if (path === '/stores/mine') data = { store };
    else if (path === '/inventory/list') data = { products: [product] };
    else if (path === '/inventory/dashboard' || path === '/purchases/stats') data = { stats: {} };
    else if (path === '/categories') data = { categories: [] };
    else if (path === '/purchases') data = { purchases: [{ _id: 'purchase-1', createdAt: '2026-11-28T10:00:00Z', supplierId: { name: 'Supplier' }, items: [], totalAmount: 100, paidAmount: 50, paymentStatus: 'PARTIAL' }] };
    else if (path === '/audit-logs') {
      meta.total = 87; meta.totalPages = 18;
      data = Array.from({ length: 5 }, (_, i) => ({ _id: `log-${meta.page}-${i}`, action: 'admin_login', description: `Login page ${meta.page}`, createdAt: '2026-11-28T10:00:00Z', performedBy: { name: 'Owner', role: 'store_owner' } }));
    } else if (path === '/coupons') data = [{ _id: 'coupon-1', code: 'SAVE50', type: 'flat', value: 50, minOrderValue: 500, usedCount: 0, usageLimitTotal: 10, usageLimitPerUser: 1, isActive: true }];
    else if (path === '/offers') data = { offers: [{ _id: 'offer-1', title: 'Festival Combo', type: 'combo', bundlePrice: 299, isActive: true, description: 'Everyday essentials together' }] };
    return route.fulfill({ json: { status: 'success', data, meta } });
  });
}

for (const width of [390, 1440]) {
  for (const [path, label] of [['inventory', 'variants'], ['purchases', 'purchases'], ['audit-logs', 'audit logs']]) {
    test(`${path} pagination sits outside the card at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await fixture(page);
      await page.goto(`/store/${path}`);
      const pagination = page.getByRole('navigation', { name: `${label} pagination` });
      await expect(pagination).toBeVisible();
      expect(await pagination.evaluate((el) => el.closest('.card'))).toBeNull();
      const tableCard = page.locator('.card').filter({ has: page.locator('table') });
      expect((await pagination.boundingBox()).y).toBeGreaterThanOrEqual((await tableCard.boundingBox()).y + (await tableCard.boundingBox()).height);
      if (path === 'audit-logs') {
        await pagination.getByRole('button', { name: 'Next', exact: true }).click();
        await expect(pagination).toContainText('6–10 of 87 audit logs · Page 2 of 18');
        await expect(page.getByText('Login page 2').first()).toBeVisible();
      }
      await page.screenshot({ path: `.cache/ui-review/${path}-${width}.png`, fullPage: true });
    });
  }

  for (const [path, button, title] of [['coupons', 'Add Coupon', 'Create Coupon'], ['offers', 'New Offer', 'New Offer']]) {
    test(`${path} cards and forms fit at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 1000 });
      await fixture(page);
      await page.goto(`/store/${path}`);
      await expect(page.locator('.promotion-card')).toBeVisible();
      await page.screenshot({ path: `.cache/ui-review/${path}-${width}.png`, fullPage: true });
      await page.getByRole('button', { name: button, exact: true }).click();
      const dialog = page.getByRole('dialog', { name: title, exact: true });
      await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await dialog.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
      if (path === 'offers') {
        await dialog.getByRole('button', { name: 'Buy X Get Y', exact: true }).click();
        await expect(dialog.getByText('Buy Quantity (X)', { exact: true })).toBeVisible();
        await dialog.getByRole('button', { name: 'Bulk Discount', exact: true }).click();
        await dialog.getByRole('button', { name: 'Add Tier' }).click();
        await expect(dialog.getByPlaceholder('Min Qty')).toHaveCount(2);
      }
      await page.screenshot({ path: `.cache/ui-review/${path}-form-${width}.png`, fullPage: true });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('button', { name: button, exact: true })).toBeFocused();
    });
  }
}
