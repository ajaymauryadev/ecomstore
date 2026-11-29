import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

for (const width of [390, 1440]) {
  test(`missed catalog updates recover after reconnect during an older probe at ${width}px`, async ({ page, request, storefront }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 900 });
    const slug = 'phase4-recovery-' + width;
    const credentials = { email: slug + '@example.com', password: 'Phase4Recovery123!' };
    const { product } = await storefront.seedStore(slug, credentials);
    // A separate actor changes catalog data. The browsing guest has no sockets
    // and must recover missed events exclusively from the durable counters.
    const login = await request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: credentials });
    expect(login.status()).toBe(200);
    const token = (await login.json()).data.accessToken;
    const revisionPath = `/api/v1/storefront/${slug}/sync-revision`;
    const initialRevision = page.waitForResponse(response => new URL(response.url()).pathname === revisionPath);
    await page.goto(storefront.origin + '/s/' + slug);
    await expect(page.getByText('Pickup Test Rice', { exact: true }).first()).toBeVisible();
    // Establish the baseline explicitly; do not make this race test depend on
    // where the minute heartbeat lands relative to public catalog startup.
    await page.evaluate(() => dispatchEvent(new Event('saved-data-reconnect')));
    await initialRevision;
    // A fulfilled response must finish reaching the sync coordinator before
    // the deliberately held request starts.
    await page.waitForLoadState('networkidle');
    let release, captured;
    const held = new Promise(resolve => { release = resolve; });
    const ready = new Promise(resolve => { captured = resolve; });
    let probes = 0, productReads = 0;
    page.on('request', request => {
      if (new URL(request.url()).pathname === `/api/v1/storefront/${slug}/products`) productReads++;
    });
    await page.route('**' + revisionPath, async route => {
      probes++;
      if (probes !== 1) return route.continue();
      const response = await route.fetch();
      const body = await response.body();
      captured();
      await held;
      await route.fulfill({ response, body });
    });
    try {
      await page.evaluate(() => dispatchEvent(new Event('saved-data-reconnect')));
      await ready;
      const result = await request.put(storefront.apiOrigin + '/api/v1/products/' + product._id, {
        headers: { Authorization: 'Bearer ' + token }, data: { name: 'Recovered catalog rice' },
      });
      expect(result.status()).toBe(200);
      await page.evaluate(() => {
        for (let i = 0; i < 5; i++) dispatchEvent(new Event('saved-data-reconnect'));
      });
      await expect(page.getByText('Pickup Test Rice', { exact: true }).first()).toBeVisible();
      release();
      await expect(page.getByText('Recovered catalog rice', { exact: true }).first()).toBeVisible();
      expect(probes).toBe(2);
      expect(productReads).toBe(1);
      await expect(page.getByText('Something went wrong', { exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    } finally { release(); }
  });
}
