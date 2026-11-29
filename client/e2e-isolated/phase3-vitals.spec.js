import { writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import Notification from '../../server/src/models/Notification.js';
import { test } from './storefront-fixture.js';

const percentile = (samples, fraction) => {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
};

test('records five comparable inbox navigation and filter interactions per viewport', async ({ browser, storefront }) => {
  test.setTimeout(240000);
  const slug = 'phase3-vitals';
  const credentials = { email: 'phase3-vitals@example.com', password: 'Phase3Vitals123!' };
  const { store } = await storefront.seedStore(slug, credentials);
  await Notification.create([
    { tenantId: store._id, role: 'admin', type: 'new_order', title: 'Unread fixture event', isRead: false },
    { tenantId: store._id, role: 'admin', type: 'low_stock', title: 'Read fixture event', isRead: true },
  ]);
  const raw = {};
  for (const viewport of [{ width: 1365, height: 768 }, { width: 390, height: 844 }]) {
    const samples = [];
    for (let index = 0; index < 5; index++) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.phase3Vitals = { cls: 0, events: [] };
        try { new PerformanceObserver((list) => list.getEntries().forEach((entry) => {
          if (!entry.hadRecentInput) window.phase3Vitals.cls += entry.value;
        })).observe({ type: 'layout-shift', buffered: true }); } catch { /* Unsupported. */ }
        try { new PerformanceObserver((list) => list.getEntries().forEach((entry) => {
          if (entry.interactionId) window.phase3Vitals.events.push(entry.duration);
        })).observe({ type: 'event', buffered: true, durationThreshold: 16 }); } catch { /* Unsupported. */ }
      });
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      const requests = new Map();
      cdp.on('Network.requestWillBeSent', (event) => {
        if (event.request.url.includes('/api/v1/')) requests.set(event.requestId, { bytes: 0 });
      });
      cdp.on('Network.loadingFinished', (event) => {
        if (requests.has(event.requestId)) requests.get(event.requestId).bytes = event.encodedDataLength;
      });
      try {
        expect((await context.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials })).status()).toBe(200);
        await page.goto(`${storefront.origin}/store/notifications`, { waitUntil: 'domcontentloaded' });
        const main = page.locator('main');
        await expect(main.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
        const headingMs = await page.evaluate(() => performance.now());
        await expect(main.getByText('2 total')).toBeVisible();
        const freshMs = await page.evaluate(() => performance.now());
        const filterStart = await page.evaluate(() => performance.now());
        await main.getByRole('button', { name: 'Unread', exact: true }).click();
        await expect(main.getByText('1 total')).toBeVisible();
        await expect(main.getByText('Read fixture event', { exact: true })).toHaveCount(0);
        const filterMs = await page.evaluate((started) => performance.now() - started, filterStart);
        await main.getByRole('button', { name: 'All', exact: true }).last().click();
        await expect(main.getByText('2 total')).toBeVisible();
        await page.waitForTimeout(100);
        const vitals = await page.evaluate(() => ({ ...window.phase3Vitals,
          documentNavigations: performance.getEntriesByType('navigation').length }));
        samples.push({ headingMs: Math.round(headingMs), freshMs: Math.round(freshMs), filterMs: Math.round(filterMs),
          cls: Number(vitals.cls.toFixed(4)), observedInteractionDurationsMs: vitals.events,
          documentNavigations: vitals.documentNavigations, apiRequests: requests.size,
          apiBytes: [...requests.values()].reduce((sum, row) => sum + row.bytes, 0) });
      } finally { await context.close(); }
    }
    raw[viewport.width] = samples;
  }
  const report = { condition: 'Chromium disposable Mongo/API fixture, production preview, same five fresh contexts per viewport; service worker blocked; first inbox and Unread→All filter',
    build: process.env.PHASE2_PREVIEW_DIST ? 'phase3 checkpoint' : 'phase3 final',
    summary: Object.fromEntries(Object.entries(raw).map(([width, rows]) => [width, Object.fromEntries(
      ['headingMs', 'freshMs', 'filterMs', 'cls', 'apiRequests', 'apiBytes'].map((key) =>
        [key, { p50: percentile(rows.map((row) => row[key]), 0.5), p75: percentile(rows.map((row) => row[key]), 0.75), p95: percentile(rows.map((row) => row[key]), 0.95) }])
    )])), raw };
  if (process.env.PHASE3_VITALS_OUTPUT) await writeFile(process.env.PHASE3_VITALS_OUTPUT, JSON.stringify(report, null, 2));
  await test.info().attach('phase3-vitals', { body: JSON.stringify(report), contentType: 'application/json' });
});
