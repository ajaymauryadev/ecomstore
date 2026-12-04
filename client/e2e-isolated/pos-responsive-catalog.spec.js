import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('POS catalog remains readable across phone, tablet and desktop widths', async ({ page, storefront }) => {
  const email = 'pos-responsive@example.com';
  const password = 'LayoutCheck123!';
  const { product } = await storefront.seedStore('pos-responsive', { email, password });
  product.name = 'Aas hirwad Atta';
  product.variants = [
    { name: '1 piece', retailPrice: 250, stock: 100 },
    { name: '5 kg family pack', retailPrice: 950, stock: 100 },
  ];
  await product.save();
  const login = await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: { email, password } });
  expect(login.status()).toBe(200);
  await page.goto(storefront.origin + '/store/pos');
  await expect(page.locator('.pos-catalog-grid .pos-product-card').first()).toBeVisible();
  const samples = [];
  for (const width of [320, 360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 844 });
    const sample = await page.evaluate(() => {
      const catalog = document.querySelector('.pos-catalog-grid');
      const card = catalog.querySelector('.pos-product-card');
      const pack = card.querySelector('.pos-pack-button');
      return {
        viewport: innerWidth,
        catalogWidth: Math.round(catalog.getBoundingClientRect().width),
        cardWidth: Math.round(card.getBoundingClientRect().width),
        packWidth: Math.round(pack.getBoundingClientRect().width),
        columns: getComputedStyle(catalog).gridTemplateColumns,
        documentWidth: document.documentElement.scrollWidth,
      };
    });
    samples.push(sample);
    expect(sample.documentWidth, JSON.stringify(sample)).toBeLessThanOrEqual(width + 1);
    expect(sample.cardWidth, JSON.stringify(sample)).toBeGreaterThanOrEqual(250);
    await expect(page.locator('.pos-catalog-grid').getByRole('button', { name: /Aas hirwad Atta 1 piece/ })).toBeVisible();
    if (width >= 1024) {
      const nestedScrollers = await page.evaluate(() => [...document.querySelectorAll('.pos-workspace *')]
        .filter((element) => element.scrollHeight > element.clientHeight + 1
          && ['auto', 'scroll'].includes(getComputedStyle(element).overflowY))
        .map((element) => element.className));
      expect(nestedScrollers, JSON.stringify(sample)).toEqual([]);
    }
    if (width === 1440) {
      await page.locator('.pos-catalog-grid').getByRole('button', { name: /Aas hirwad Atta 1 piece/ }).click();
      await expect(page.getByRole('button', { name: /Aas hirwad Atta 5 kg family pack/ })).toBeVisible();
    }
  }
  console.log('POS responsive samples:', JSON.stringify(samples));
});
