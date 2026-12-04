import { writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('records public, dashboard, POS and product route cold/warm costs', async ({ browser, storefront }) => {
  test.setTimeout(900_000);
  test.skip(process.env.STOREFRONT_PRODUCTION !== 'true');
  const routes = [
    { name: 'public', path: ({ slug }) => `/s/${slug}`, marker: /^Measured product \d{2}$/ },
    { name: 'dashboard', path: '/store/dashboard', marker: /Welcome|Good (morning|afternoon|evening)/i, owner: true },
    { name: 'pos', path: '/store/pos', marker: /^Measured product \d{2}$/, owner: true },
    { name: 'products', path: '/store/products', marker: /^Measured product \d{2}$/, owner: true },
  ];
  const samples = [];
  const count = Number(process.env.PHASE11_ROUTE_SAMPLES || 20);
  const fixtures = [];
  for (let sample = 0; sample < count; sample++) {
    const slug = `phase11-measured-${sample}`;
    const credentials = { email: `${slug}@example.com`, password: 'Phase11Fixture123!' };
    const { store } = await storefront.seedStore(slug, credentials);
    await storefront.Product.insertMany(Array.from({ length: 60 }, (_, i) => ({ tenantId: store._id,
      name: `Measured product ${String(i).padStart(2, '0')}`, isOnline: true,
      variants: [{ name: 'Pack', unit: 'piece', retailPrice: 100, stock: 20 }] })));
    fixtures.push({ slug, credentials });
  }
  const { authLimiter, refreshLimiter } = await import('../../server/src/middleware/rateLimiter.js');
  for (const route of routes) for (let sample = 0; sample < count; sample++) {
    const fixture = fixtures[sample];
    const context = await browser.newContext({ viewport: { width: 1365, height: 768 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('https://fonts.googleapis.com/**', request => request.fulfill({ contentType: 'text/css', body: '' }));
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Performance.enable');
    const traffic = [];
    let arm = 'cold';
    cdp.on('Network.requestWillBeSent', event => {
      if (event.request.method !== 'GET') return;
      const url = new URL(event.request.url);
      if (url.origin !== storefront.origin) return;
      traffic.push({ id: event.requestId, arm, path: url.pathname, bytes: 0 });
    });
    cdp.on('Network.loadingFinished', event => {
      const row = traffic.find(item => item.id === event.requestId);
      if (row) row.bytes = event.encodedDataLength;
    });
    try {
      if (route.owner) {
        authLimiter.resetKey(new URL(storefront.origin).hostname);
        refreshLimiter.resetKey(new URL(storefront.origin).hostname);
        expect((await context.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: fixture.credentials })).status()).toBe(200);
      }
      const address = storefront.origin + (typeof route.path === 'function' ? route.path(fixture) : route.path);
      const marker = route.name === 'dashboard' ? page.getByRole('heading', { name: route.marker }) : page.getByText(route.marker).first();
      const start = performance.now();
      await page.goto(address);
      await expect(marker).toBeVisible();
      const coldMs = performance.now() - start;
      await page.waitForLoadState('networkidle');
      await cdp.send('HeapProfiler.collectGarbage');
      const coldHeap = (await cdp.send('Performance.getMetrics')).metrics.find(item => item.name === 'JSHeapUsedSize')?.value;
      arm = 'warm';
      const warmStart = performance.now();
      await page.reload();
      await expect(marker).toBeVisible();
      const warmMs = performance.now() - warmStart;
      await page.waitForLoadState('networkidle');
      await cdp.send('HeapProfiler.collectGarbage');
      const warmHeap = (await cdp.send('Performance.getMetrics')).metrics.find(item => item.name === 'JSHeapUsedSize')?.value;
      const totals = (phase) => ({ requests: traffic.filter(row => row.arm === phase).length,
        apiRequests: traffic.filter(row => row.arm === phase && row.path.startsWith('/api/')).length,
        bytes: traffic.filter(row => row.arm === phase).reduce((sum, row) => sum + row.bytes, 0) });
      samples.push({ route: route.name, sample, coldMs, warmMs, coldHeap, warmHeap,
        cold: totals('cold'), warm: totals('warm'), traffic: traffic.map(({ id, ...row }) => row) });
    } finally { await context.close(); }
  }
  await writeFile(process.env.PHASE11_ROUTE_OUTPUT || '../docs/performance/phase11/routes.json', JSON.stringify({
    conditions: { browser: browser.version(), viewport: '1365x768', contextsPerRoute: count, fixtureProducts: 61,
      serviceWorkers: 'blocked for route comparison', fontCSS: 'empty local stub', network: 'loopback',
      cache: 'fresh context then same-page reload', heap: 'CDP JSHeapUsedSize after collectGarbage',
      bytes: 'CDP encodedDataLength including headers' }, samples }, null, 2));
});
