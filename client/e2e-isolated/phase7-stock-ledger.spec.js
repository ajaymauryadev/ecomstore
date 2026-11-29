import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

for (const width of [390, 1440]) {
  test(`stock history keeps pages and variant/movement filters correct at ${width}px`, async ({ page, storefront }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 900 });
    const slug = 'phase7-history-' + width;
    const credentials = { email: slug + '@example.com', password: 'Phase7History123!' };
    const { store, product } = await storefront.seedStore(slug, credentials);
    product.variants.push({ name: '2 kg', unit: 'kg', retailPrice: 180, stock: 50 });
    await product.save();
    await storefront.StockLedger.create(Array.from({ length: 120 }, (_, i) => ({
      tenantId: store._id, productId: product._id, variantId: product.variants[i % 2]._id,
      createdBy: store.ownerId, movementType: i % 3 ? 'ADJUSTMENT_ADD' : 'ADJUSTMENT_REMOVE',
      quantityChange: i % 3 ? 1 : -1, balanceBefore: 1000 + i, balanceAfter: 1000 + i + (i % 3 ? 1 : -1),
      note: 'History ' + i, createdAt: new Date(Date.UTC(2026, 10, 29) + i * 1000),
    })));
    expect((await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: credentials })).status()).toBe(200);
    const apiPath = '/api/v1/inventory/ledger/' + product._id;
    const response = predicate => page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === apiPath && predicate(url.searchParams);
    });
    const initial = response(() => true);
    await page.goto(storefront.origin + '/store/inventory/ledger/' + product._id);
    await expect(page.getByRole('heading', { name: 'Stock Ledger', exact: true })).toBeVisible();
    const first = await (await initial).json();
    expect(first.meta.total).toBe(120);
    expect(first.data.entries[0].note).toBe('History 119');
    await expect(page.getByText('History 119', { exact: true })).toBeVisible();
    const pagination = page.getByRole('navigation', { name: 'stock entries pagination' });
    const next = response(params => params.get('page') === '2');
    await pagination.getByRole('button', { name: 'Next', exact: true }).click();
    const second = await (await next).json();
    expect(second.meta.total).toBe(120);
    expect(second.data.entries[0].note).toBe('History ' + (119 - first.meta.limit));
    await expect(page.getByText(second.data.entries[0].note, { exact: true })).toBeVisible();
    const variant = response(params => params.get('variantId') === String(product.variants[1]._id));
    await page.getByRole('combobox').nth(0).selectOption(String(product.variants[1]._id));
    const variantRows = await (await variant).json();
    expect(variantRows.meta.total).toBe(60);
    expect(variantRows.data.entries.every(entry => entry.variantId === String(product.variants[1]._id))).toBe(true);
    const filtered = response(params => params.get('movementType') === 'ADJUSTMENT_ADD');
    await page.getByRole('combobox').nth(1).selectOption('ADJUSTMENT_ADD');
    const filteredRows = await (await filtered).json();
    expect(filteredRows.meta.total).toBe(40);
    expect(filteredRows.data.entries.every(entry => entry.movementType === 'ADJUSTMENT_ADD')).toBe(true);
    const empty = response(params => params.get('movementType') === 'PURCHASE_IN');
    await page.getByRole('combobox').nth(1).selectOption('PURCHASE_IN');
    const emptyRows = await (await empty).json();
    expect(emptyRows.meta.total).toBe(0);
    expect(emptyRows.data.entries).toEqual([]);
    await expect(page.getByText('No ledger entries yet', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
}
