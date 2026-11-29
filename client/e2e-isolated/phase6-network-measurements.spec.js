import { writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('records matched cold and warm route API waterfalls under normal and constrained networks', async ({ browser, storefront }) => {
  test.setTimeout(240000);
  const slug = 'phase6-waterfall';
  const credentials = { email: slug + '@example.com', password: 'Phase6Fixture123!' };
  const { store } = await storefront.seedStore(slug, credentials);
  await storefront.Product.insertMany(Array.from({ length: 60 }, (_, i) => ({ tenantId: store._id, name: `Measured product ${String(i).padStart(2, '0')}`, isOnline: true,
    variants: [{ name: 'Pack', unit: 'piece', retailPrice: 100, stock: 20 }] })));
  const samples = [];
  for (const connection of ['4g', '3g']) for (const role of ['guest', 'owner']) for (let sample = 0; sample < 3; sample++) {
    const context = await browser.newContext({ viewport: { width: 1365, height: 768 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.addInitScript(connection => Object.defineProperty(navigator, 'connection', { configurable: true,
      value: { effectiveType: connection, saveData: false, addEventListener() {}, removeEventListener() {} } }), connection);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    if (connection === '3g') await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 250000, uploadThroughput: 125000 });
    const entries = new Map();
    let arm = 'cold';
    cdp.on('Network.requestWillBeSent', event => {
      const url = new URL(event.request.url);
      if (url.pathname.startsWith('/api/v1/') && event.request.method === 'GET') entries.set(event.requestId, {
        arm, path: url.pathname, query: url.search, started: event.timestamp,
      });
    });
    cdp.on('Network.responseReceived', event => {
      const row = entries.get(event.requestId);
      if (row) { row.status = event.response.status; row.responseMs = (event.timestamp - row.started) * 1000; }
    });
    cdp.on('Network.loadingFinished', event => {
      const row = entries.get(event.requestId);
      if (row) { row.durationMs = (event.timestamp - row.started) * 1000; row.encodedBytes = event.encodedDataLength; }
    });
    try {
      if (role === 'owner') expect((await context.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: credentials })).status()).toBe(200);
      const path = role === 'owner' ? '/store/products' : '/s/' + slug;
      let started = Date.now();
      await page.goto(storefront.origin + path);
      await expect(page.getByText(/^Measured product \d{2}$/).first()).toBeVisible();
      const coldUsefulMs = Date.now() - started;
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(800);
      arm = 'transition';
      await page.evaluate(path => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); }, role === 'owner' ? '/store/categories' : '/s/' + slug + '/categories');
      await expect(page.getByRole('heading', { name: role === 'owner' ? 'Categories' : 'All Categories', exact: true })).toBeVisible();
      await page.waitForLoadState('networkidle');
      arm = 'warm';
      started = Date.now();
      await page.evaluate(path => { history.pushState({}, '', path); dispatchEvent(new PopStateEvent('popstate')); }, path);
      await expect(page.getByText(/^Measured product \d{2}$/).first()).toBeVisible();
      const warmUsefulMs = Date.now() - started;
      await page.waitForTimeout(800);
      const requests = [...entries.values()].filter(row => ['cold', 'warm'].includes(row.arm));
      expect(requests.filter(row => row.status >= 400)).toEqual([]);
      samples.push({ connection, role, sample, coldUsefulMs, warmUsefulMs, requests,
        coldRequests: requests.filter(row => row.arm === 'cold').length,
        warmRequests: requests.filter(row => row.arm === 'warm').length,
        coldEncodedBytes: requests.filter(row => row.arm === 'cold').reduce((sum, row) => sum + (row.encodedBytes ?? 0), 0),
        warmEncodedBytes: requests.filter(row => row.arm === 'warm').reduce((sum, row) => sum + (row.encodedBytes ?? 0), 0) });
    } finally { await context.close(); }
  }
  if (process.env.PHASE6_NETWORK_OUTPUT) await writeFile(process.env.PHASE6_NETWORK_OUTPUT, JSON.stringify({ conditions: {
    browser: browser.version(), viewport: '1365x768', contextsPerRoleConnection: 3, fixtureProducts: 61, serviceWorkers: 'blocked', fontCSS: 'empty local stub',
    constrained: { latencyMs: 100, downloadBytesPerSecond: 250000, uploadBytesPerSecond: 125000, navigatorType: '3g' }, normal: 'loopback, navigator 4g',
    bytes: 'Chromium Network.loadingFinished encodedDataLength, API GET responses only', cache: 'fresh context cold; same-context route revisit warm',
  }, samples }, null, 2));
});
