import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('bad JavaScript, HTTP errors and quota leave the active shell and two tabs usable', async ({ page, storefront }) => {
  test.setTimeout(120_000);
  test.skip(process.env.STOREFRONT_PRODUCTION !== 'true');
  const swPath = resolve('dist/sw.js');
  const original = await readFile(swPath, 'utf8');
  await page.goto(`${storefront.origin}/login`);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const oldNames = await page.evaluate(() => caches.keys());
  const second = await page.context().newPage();
  await second.goto(`${storefront.origin}/register`);
  try {
    for (const fault of ['html', 'http', 'quota']) {
      const injection = fault === 'quota'
        ? "Cache.prototype.put = async () => { throw new DOMException('Test quota', 'QuotaExceededError'); };"
        : `const nativeFetch = fetch; self.fetch = (path, opts) => String(path).endsWith('/startup.css') ? Promise.resolve(new Response('<html>bad asset</html>', {status: ${fault === 'http' ? 503 : 200}, headers: {'content-type': 'text/html'}})) : nativeFetch(path, opts);`;
      const changed = injection + original.replace(/const SHELL = 'kirana-shell-[^']+';/, `const SHELL = 'kirana-shell-fault-${fault}';`);
      await writeFile(swPath, changed);
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        window.failedWorker = new Promise((done) => registration.addEventListener('updatefound', () => {
          const worker = registration.installing;
          worker.addEventListener('statechange', () => { if (worker.state === 'redundant') done(true); });
        }, { once: true }));
        await registration.update();
      });
      expect(await page.evaluate(() => window.failedWorker)).toBe(true);
      expect(await page.evaluate(() => caches.keys())).toEqual(oldNames);
      expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))).toBe(false);
      await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
      await expect(second.getByRole('button', { name: /create store/i })).toBeVisible();
    }
    await page.context().setOffline(true);
    await page.reload();
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
    await second.reload();
    await expect(second.getByRole('button', { name: /create store/i })).toBeVisible();
  } finally { await writeFile(swPath, original); }
});

test('report charts execute only when their chart is visible; table tab keeps its saved choice', async ({ page, storefront }) => {
  const credentials = { email: 'chart8@example.com', password: 'Chart8Owner123!' };
  await storefront.seedStore('chart8', credentials);
  expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials })).status()).toBe(200);
  let release;
  const pending = new Promise((done) => { release = done; });
  await page.route('**/api/v1/reports/daily-sales?*', async (route) => { await pending; await route.continue(); });
  await page.goto(`${storefront.origin}/store/reports`);
  await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some((entry) => /ReportChart-|PieChart-/.test(entry.name)))).toBe(false);
  release();
  await expect(page.locator('.recharts-wrapper')).toBeVisible();
  await page.getByRole('button', { name: 'Stock', exact: true }).click();
  await expect(page.locator('.recharts-wrapper')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Stock', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => performance.getEntriesByType('resource').some((entry) => /ReportChart-|PieChart-/.test(entry.name)))).toBe(false);
});
