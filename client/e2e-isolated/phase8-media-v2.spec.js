import { writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('delayed public product media retains its geometry on mobile and desktop', async ({ browser, storefront }) => {
  const { product } = await storefront.seedStore('media8');
  product.images = [{ url: 'https://images.example.test/phase8.svg', isMain: true }];
  await product.save();
  const rows = [];
  for (const width of [390, 1365]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    const page = await context.newPage();
    let release;
    const delayed = new Promise((done) => { release = done; });
    await page.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('https://images.example.test/**', async (route) => {
      await delayed;
      await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="640" height="640" fill="#22c55e"/></svg>' });
    });
    try {
      await page.goto(`${storefront.origin}/s/media8/p/${product._id}`, { waitUntil: 'domcontentloaded' });
      const image = page.getByRole('img', { name: product.name, exact: true });
      await expect(image).toBeVisible();
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const before = await image.boundingBox();
      await page.evaluate(() => {
        window.mediaCLS = 0;
        new PerformanceObserver((list) => list.getEntries().forEach((entry) => {
          if (!entry.hadRecentInput) window.mediaCLS += entry.value;
        })).observe({ type: 'layout-shift' });
      });
      release();
      await expect.poll(() => image.evaluate((node) => node.complete && node.naturalWidth > 0)).toBe(true);
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const after = await image.boundingBox();
      expect(after).toEqual(before);
      const cls = await page.evaluate(() => window.mediaCLS);
      expect(cls).toBe(0);
      rows.push({ width, before, after, delayedImageCLS: cls });
    } finally { release(); await context.close(); }
  }
  await writeFile('../docs/performance/phase8/v2-media.json', JSON.stringify(rows, null, 2));
});
