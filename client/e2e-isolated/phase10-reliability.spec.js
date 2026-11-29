import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

for (const width of [390, 1440]) {
  test(`purchase, stock adjustment and return reconcile a lost committed response at ${width}px`, async ({ page, storefront }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 1000 });
    const credentials = { email: `phase10-${width}@example.com`, password: 'Phase10Retry123!' };
    const { store, product } = await storefront.seedStore(`phase10-${width}`, credentials);
    const login = await page.request.post(storefront.origin + '/api/v1/auth/login', { data: credentials });
    expect(login.status()).toBe(200);
    const token = (await login.json()).data.accessToken;
    await page.goto(storefront.origin + '/store/purchases/new');
    await page.getByRole('button', { name: /click to select product/i }).click();
    await page.getByRole('dialog', { name: 'Select Product' }).getByRole('button', { name: /Pickup Test Rice/ }).click();
    let committed, original;
    await page.route('**/api/v1/purchases', async route => {
      original = { body: route.request().postDataJSON(), key: (await route.request().allHeaders())['idempotency-key'] };
      const response = await route.fetch();
      committed = { status: response.status(), body: await response.json() };
      await route.abort('failed');
    }, { times: 1 });
    await page.getByRole('button', { name: 'Save Purchase & Update Stock' }).click();
    const retry = page.getByRole('button', { name: 'Retry original purchase' });
    await expect(retry).toBeEnabled();
    expect(committed.status).toBe(201);
    const automaticWrites = [];
    const observeWrites = request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/purchases') automaticWrites.push(request);
    };
    page.on('request', observeWrites);
    await page.reload();
    await expect(retry).toBeEnabled();
    await page.context().setOffline(true);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.context().setOffline(false);
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
    // Observe the reconnect window before the cashier explicitly retries.
    await page.waitForTimeout(1000);
    expect(automaticWrites).toHaveLength(0);
    page.off('request', observeWrites);
    await page.getByPlaceholder('INV-001').fill('EDITED AFTER COMMIT');
    const responsePromise = page.waitForResponse(r => r.url().endsWith('/api/v1/purchases') && r.request().method() === 'POST');
    await retry.click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    expect((await response.request().allHeaders())['idempotency-key']).toBe(original.key);
    expect(response.request().postDataJSON()).toEqual(original.body);
    expect((await response.json()).data.purchase._id).toBe(committed.body.data.purchase._id);
    await expect(page).toHaveURL(/\/store\/purchases$/);
    expect(await storefront.PurchaseEntry.countDocuments({ tenantId: store._id })).toBe(1);
    expect(await storefront.StockLedger.countDocuments({ productId: product._id })).toBe(1);
    expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(101);

    await page.goto(storefront.origin + '/store/inventory');
    await page.getByRole('button', { name: /Adjust stock for Pickup Test Rice/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Stock Adjustment' });
    await dialog.getByPlaceholder('Enter quantity').fill('2');
    await dialog.getByRole('button', { name: /Manual Correction/ }).click();
    let adjustment;
    await page.route('**/api/v1/inventory/adjust', async route => {
      adjustment = { body: route.request().postDataJSON(), key: (await route.request().allHeaders())['idempotency-key'] };
      expect((await route.fetch()).status()).toBe(200);
      await route.abort('failed');
    }, { times: 1 });
    await dialog.getByRole('button', { name: 'Add Stock', exact: true }).last().click();
    const retryAdjustment = dialog.getByRole('button', { name: 'Retry original adjustment' });
    await expect(retryAdjustment).toBeEnabled();
    await dialog.getByPlaceholder('Enter quantity').fill('9');
    const adjustedPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/inventory/adjust') && r.request().method() === 'POST');
    await retryAdjustment.click();
    const adjusted = await adjustedPromise;
    expect(adjusted.status()).toBe(200);
    expect(adjusted.request().postDataJSON()).toEqual(adjustment.body);
    expect((await adjusted.request().allHeaders())['idempotency-key']).toBe(adjustment.key);
    await expect(dialog).not.toBeVisible();
    expect(await storefront.StockLedger.countDocuments({ productId: product._id })).toBe(2);
    expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(103);

    const sold = await page.request.post(storefront.origin + '/api/v1/pos/order', { headers: { Authorization: 'Bearer ' + token },
      data: { items: [{ productId: String(product._id), variantId: String(product.variants[0]._id), qty: 1 }] } });
    expect(sold.status()).toBe(201);
    const bill = (await sold.json()).data.order;
    await page.goto(storefront.origin + '/store/returns');
    await page.getByRole('button', { name: 'New Return', exact: true }).click();
    await page.getByPlaceholder('Search order number...').fill(bill.orderNumber);
    await page.getByRole('button', { name: new RegExp(bill.orderNumber) }).click();
    await page.getByRole('button', { name: /Pickup Test Rice.*1 kg/ }).click();
    let returned;
    await page.route('**/api/v1/returns', async route => {
      returned = { body: route.request().postDataJSON(), key: (await route.request().allHeaders())['idempotency-key'] };
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      returned.id = (await response.json()).data.return._id;
      await route.abort('failed');
    }, { times: 1 });
    await page.getByRole('button', { name: 'Create Return', exact: true }).click();
    const retryReturn = page.getByRole('button', { name: 'Retry original return' });
    await expect(retryReturn).toBeEnabled();
    await page.getByPlaceholder('Notes...').fill('Edited after commit');
    const returnedPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/returns') && r.request().method() === 'POST');
    await retryReturn.click();
    const returnResponse = await returnedPromise;
    expect(returnResponse.status()).toBe(200);
    expect(returnResponse.request().postDataJSON()).toEqual(returned.body);
    expect((await returnResponse.request().allHeaders())['idempotency-key']).toBe(returned.key);
    expect((await returnResponse.json()).data.return._id).toBe(returned.id);
    await expect(retryReturn).not.toBeVisible();
    expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(102);

  });
}
