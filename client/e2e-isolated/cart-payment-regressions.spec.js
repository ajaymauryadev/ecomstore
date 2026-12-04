import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('pickup cart reaches checkout and submitted payments render in the owner queue', async ({ page, browser, storefront }) => {
  test.setTimeout(90000);
  const password = 'Payment-regression-123';
  const email = 'queue-owner@example.test';
  const { store, product } = await storefront.seedStore('cart-payment-regression', { email, password });
  store.paymentSettings = { upiId: '6394746719@ybl', upiName: 'Ajay Maurya' };
  await store.save();
  const phone = '9876543210';
  await storefront.User.create({ tenantId: store._id, role: 'customer', name: 'Regression Buyer', phone, password });
  const errors = [];
  const captureErrors = (surface) => {
    surface.on('pageerror', (error) => errors.push(error.message));
    surface.on('console', (message) => {
      if (message.type() === 'error' && !message.text().includes('401')) errors.push(message.text());
    });
  };
  captureErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(storefront.origin + '/store/' + store.slug + '/auth');
  await page.getByLabel('Mobile number').fill(phone);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(`${storefront.origin}/store/${store.slug}`);
  await page.goto(storefront.origin + '/store/' + store.slug + '/product/' + product._id);
  await page.getByRole('button', { name: 'Add to Cart' }).click();
  await page.getByRole('heading', { name: 'My Cart (1)' }).locator('..').getByRole('button').click();
  await page.goto(storefront.origin + '/store/' + store.slug + '/cart');
  await expect(page.getByRole('heading', { name: 'My Cart', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Store Pickup', exact: true }).click();
  await page.getByRole('button', { name: 'Home Delivery', exact: true }).click();
  await page.getByRole('button', { name: 'Store Pickup', exact: true }).click();
  await page.getByRole('button', { name: 'Proceed to Checkout' }).click();
  await expect(page).toHaveURL(`${storefront.origin}/store/${store.slug}/checkout`);
  await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Store Pickup/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^UPI ID Transfer/ }).click();
  await page.getByRole('button', { name: 'Place & Pay' }).click();
  await expect(page.getByRole('heading', { name: 'Order Tracking' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/store/${store.slug}/orders/[^/]+$`));
  await page.getByLabel('UTR / Reference number').fill('TEST-REF-123');
  await page.getByRole('button', { name: 'Submit Payment Proof', exact: true }).click();
  await expect(page.getByText('Verification Pending', { exact: true })).toBeVisible();
  const order = await storefront.Order.findOne({ tenantId: store._id });

  const owner = await browser.newPage();
  if (process.env.STOREFRONT_OFFLINE_FONTS === 'true') await owner.route('https://fonts.googleapis.com/**',
    (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  captureErrors(owner);
  try {
    await owner.goto(storefront.origin + '/login');
    await owner.getByLabel('Email Address').fill(email);
    await owner.locator('input[name="password"]').fill(password);
    await owner.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(owner).toHaveURL(/\/owner\/stores\/[^/]+\/dashboard$/);
    await owner.getByRole('button', { name: 'Sales', exact: true }).click();
    const responsePromise = owner.waitForResponse((response) => response.url().includes('/admin/orders/payment-queue') &&
      new URL(response.url()).searchParams.get('limit') !== '1');
    await owner.getByRole('link', { name: /^Payments/ }).first().click();
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const queue = (await response.json()).data;
    expect(queue[0].items).toEqual([{ name: product.name, quantity: 1 }]);
    expect(queue[0].paymentProof.screenshotFile).toBeUndefined();
    await expect(owner.getByRole('heading', { name: 'Payment Verification' })).toBeVisible();
    await expect(owner.getByText(order.orderNumber, { exact: true })).toBeVisible();
    await expect(owner.getByText('1 item: ' + product.name + ' ×1', { exact: true })).toBeVisible();
    await owner.getByRole('button', { name: 'Reject', exact: true }).click();
    await owner.getByLabel('Reason for rejection *').fill('Reference could not be confirmed');
    await owner.getByRole('button', { name: 'Reject Payment', exact: true }).click();
    await expect(owner.getByText('All clear!', { exact: true })).toBeVisible();
    await page.reload();
    await page.getByLabel('UTR / Reference number').fill('TEST-REF-456');
    await page.getByRole('button', { name: 'Submit Payment Proof', exact: true }).click();
    await expect(page.getByText('Verification Pending', { exact: true })).toBeVisible();
    await owner.getByRole('button', { name: 'Refresh payment queue' }).click();
    await expect(owner.getByText(order.orderNumber, { exact: true })).toBeVisible();
    owner.once('dialog', (dialog) => dialog.accept());
    await owner.getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(owner.getByText('All clear!', { exact: true })).toBeVisible();
    expect((await storefront.Order.findById(order._id)).status).toBe('payment_verified');
    expect(errors).toEqual([]);
  } finally {
    await owner.close();
  }
});
