import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

for (const width of [390, 1440]) {
  test(`a late older search cannot replace a newer result on a constrained network at ${width}px`, async ({ page, storefront }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true,
      value: { effectiveType: '3g', saveData: false, addEventListener() {}, removeEventListener() {} } }));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 250000, uploadThroughput: 125000 });
    const slug = 'phase6-search-' + width;
    const { store } = await storefront.seedStore(slug);
    await storefront.Product.create({ tenantId: store._id, name: 'Dal pulses', isOnline: true,
      variants: [{ name: 'Pack', unit: 'kg', retailPrice: 80, stock: 20 }] });
    await page.goto(storefront.origin + '/s/' + slug);
    await expect(page.getByText('Pickup Test Rice', { exact: true }).first()).toBeVisible();
    let release, captured;
    const gate = new Promise(resolve => { release = resolve; });
    const oldReady = new Promise(resolve => { captured = resolve; });
    const reads = [];
    await page.route('**/api/v1/storefront/' + slug + '/products?**', async route => {
      const params = new URL(route.request().url()).searchParams;
      reads.push({ search: params.get('search'), limit: params.get('limit') });
      if (params.get('search') !== 'Rice' || params.get('limit') !== '5') return route.continue();
      const response = await route.fetch();
      const body = await response.body();
      captured();
      await gate;
      await route.fulfill({ response, body });
    });
    try {
      const input = page.getByRole('textbox', { name: 'Search store products' });
      await input.fill('Rice');
      await oldReady;
      await input.fill('Dal');
      const suggestions = page.getByRole('region', { name: 'Search suggestions' });
      await expect(suggestions.getByRole('link', { name: 'Open product Dal pulses' })).toBeVisible();
      await expect(suggestions.getByRole('link', { name: 'Open product Pickup Test Rice' })).toHaveCount(0);
      const lateResponse = page.waitForResponse(response => {
        const params = new URL(response.url()).searchParams;
        return params.get('search') === 'Rice' && params.get('limit') === '5';
      });
      release();
      await lateResponse;
      await expect(suggestions.getByRole('link', { name: 'Open product Dal pulses' })).toBeVisible();
      await expect(suggestions.getByRole('link', { name: 'Open product Pickup Test Rice' })).toHaveCount(0);
      expect(reads.filter(row => row.limit === '5' && row.search === 'Rice')).toHaveLength(1);
      expect(reads.filter(row => row.limit === '5' && row.search === 'Dal')).toHaveLength(1);
      await suggestions.getByRole('link', { name: 'Open product Dal pulses' }).click();
      await expect(page.getByRole('heading', { name: 'Dal pulses', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Add to Cart', exact: true })).toBeVisible();
    } finally { release(); }
  });
}
