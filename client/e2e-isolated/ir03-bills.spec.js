import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('named drafts survive Quick Sale, switching and refresh with reserved stock', async ({ page, storefront }) => {
  const email = 'ir03@example.com', password = 'IR03Counter123!';
  const { store, product } = await storefront.seedStore('ir03-counter', { email, password });
  const login = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: { email, password } });
  expect(login.status()).toBe(200);
  const headers = { Authorization: `Bearer ${(await login.json()).data.accessToken}` };
  const api = `${storefront.apiOrigin}/api/v1/pos/bills`;
  const create = async (displayName) => {
    const response = await page.request.post(api, { headers, data: { actionKey: randomUUID(), displayName } });
    expect(response.status()).toBe(201);
    return (await response.json()).data.bill;
  };
  const add = async (bill) => {
    const response = await page.request.post(`${api}/${bill._id}/commands`, { headers, data: {
      actionKey: randomUUID(), type: 'add_items', version: bill.version,
      items: [{ productId: product._id, variantId: product.variants[0]._id, qty: 1 }],
    } });
    expect(response.status()).toBe(200);
    return (await response.json()).data.bill;
  };
  const ajay = await add(await create('Ajay'));
  const ansh = await add(await create('Ansh'));
  expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(98);
  const openBills = async () => {
    await page.getByRole('button', { name: /^Bills .*held/ }).click();
    await expect(page.getByRole('dialog', { name: 'Customer bills & pending payments' })).toBeVisible();
  };
  await page.goto(`${storefront.origin}/store/pos?live=1`);
  await expect(page.locator('.pos-bill-queue-list')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Bills 1 held' })).toBeVisible();
  const undo = page.getByRole('button', { name: 'Undo item', exact: true });
  await expect(undo).toBeEnabled();
  await openBills();
  await expect(page.getByRole('button', { name: /Ansh.*1 item · Active/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Ajay.*1 item · held/ })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: /Ajay.*1 item ·/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await openBills();
  await expect(page.getByRole('button', { name: /Ajay.*1 item ·/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Bill Items (1)')).toBeVisible();
  await expect(undo).toBeDisabled();
  await page.reload();
  await openBills();
  await expect(page.getByRole('button', { name: /Ajay.*1 item ·/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('dialog').getByRole('button', { name: '+ Quick Sale' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: /^Pickup Test Rice 1 kg .* add/ }).click();
  const [sale] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === '/api/v1/pos/order' && response.request().method() === 'POST'),
    page.getByRole('button', { name: /Collect Payment/ }).click(),
  ]);
  expect(sale.status(), JSON.stringify(await sale.json())).toBe(201);
  expect(sale.request().postDataJSON().billId).toBeTruthy();
  expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(97);
  await page.reload();
  await openBills();
  await expect(page.getByRole('button', { name: /Ajay.*1 item ·/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Ansh.*1 item ·/ })).toBeVisible();
  expect((await storefront.CounterBill.findById(ajay._id)).lines[0].qty).toBe(1);
  expect((await storefront.CounterBill.findById(ansh._id)).lines[0].qty).toBe(1);
  expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(97);
  expect(await storefront.StockLedger.countDocuments({ tenantId: store._id, movementType: 'ORDER_SOLD' })).toBe(1);
});

test('Undo item restores the current draft and stock once, including after reload', async ({ page, storefront }) => {
  const email = 'undo-counter@example.com', password = 'UndoCounter123!';
  const { product, store } = await storefront.seedStore('undo-counter', { email, password });
  const login = await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: { email, password } });
  expect(login.status()).toBe(200);
  const stock = async () => (await storefront.Product.findById(product._id)).variants[0].stock;
  await page.goto(storefront.origin + '/store/pos');
  const add = page.getByRole('button', { name: /^Pickup Test Rice 1 kg .* add/ });
  const undo = page.getByRole('button', { name: 'Undo item', exact: true });
  await expect(undo).toBeDisabled();
  await add.click();
  await add.click();
  await expect.poll(stock).toBe(98);
  await page.reload();
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(page.getByRole('spinbutton', { name: /Quantity of Pickup Test Rice/ })).toHaveValue('1');
  await expect(undo).toBeDisabled();
  expect(await stock()).toBe(99);

  await page.setViewportSize({ width: 393, height: 852 });
  await page.locator('.pos-live-mobile-bar button').nth(1).click();
  await page.getByRole('button', { name: 'Remove Pickup Test Rice' }).click();
  await expect(page.getByText('Bill Items (0)')).toBeVisible();
  await undo.click();
  await expect(page.getByText('Bill Items (1)')).toBeVisible();
  await expect(undo).toBeDisabled();
  expect(await stock()).toBe(99);
  expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
});
