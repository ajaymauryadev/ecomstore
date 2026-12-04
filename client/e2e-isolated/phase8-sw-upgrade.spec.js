import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('workspace preparation preserves offline chunks; a waiting update keeps two POS tabs and a draft safe', async ({ page, storefront }) => {
  test.setTimeout(120_000);
  test.skip(process.env.STOREFRONT_PRODUCTION !== 'true');
  const credentials = { email: 'phase8-owner@example.com', password: 'Phase8Owner123!' };
  const { product } = await storefront.seedStore('phase8-worker', credentials);
  const login = await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: credentials });
  expect(login.status()).toBe(200);
  await page.goto(`${storefront.origin}/store/pos`);
  await page.getByRole('searchbox').fill(product.name);
  await page.getByRole('button', { name: new RegExp(product.name) }).click();
  await expect(page.getByText('Bill Items (1)')).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  const initial = await page.evaluate(async () => {
    const names = (await caches.keys()).filter((name) => name.startsWith('kirana-shell-'));
    const cache = await caches.open(names[0]);
    return { names, paths: (await cache.keys()).map((request) => new URL(request.url).pathname) };
  });
  expect(initial.names).toHaveLength(1);
  const swPath = fileURLToPath(new URL('../dist/sw.js', import.meta.url));
  const original = await readFile(swPath, 'utf8');
  const manifest = JSON.parse(original.match(/const PRECACHE = (\[[^;]+\]);/)?.[1] ?? '[]');
  const workspace = JSON.parse(original.match(/const WORKSPACE_ASSETS = (\[[^;]+\]);/)?.[1] ?? '[]');
  expect(workspace.some((path) => /ReportsPage-.*\.js$/.test(path))).toBe(true);
  await expect.poll(() => page.evaluate(async () => {
    const name = (await caches.keys()).find((value) => value.startsWith('kirana-shell-'));
    return (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname);
  }), { timeout: 30_000 }).toEqual(expect.arrayContaining([...manifest, ...workspace]));

  const secondTab = await page.context().newPage();
  await secondTab.goto(`${storefront.origin}/store/products`);
  await expect(secondTab.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();
  const changed = original.replace(/const SHELL = 'kirana-shell-[^']+';/,
    "const SHELL = 'kirana-shell-phase8-upgrade-test';");
  expect(changed).not.toBe(original);
  try {
    await writeFile(swPath, changed);
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())?.waiting)),
      { timeout: 30_000 }).toBe(true);
    expect((await page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('kirana-shell-')))).length).toBe(2);
    await expect.poll(() => page.evaluate(async () => {
      const cache = await caches.open('kirana-shell-phase8-upgrade-test');
      return (await cache.keys()).map((request) => new URL(request.url).pathname);
    }), { timeout: 30_000 }).toEqual(expect.arrayContaining([...manifest, ...workspace]));
    await expect(page.getByText('Bill Items (1)')).toBeVisible();
    await expect(secondTab.getByRole('heading', { name: 'Products', exact: true })).toBeVisible();
    await secondTab.close();
    await page.close();
    const reopened = await storefrontPage(page.context(), storefront.origin);
    try {
      await expect.poll(() => reopened.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith('kirana-shell-'))),
        { timeout: 30_000 }).toEqual([...initial.names, 'kirana-shell-phase8-upgrade-test']);
      await expect(reopened.getByText('Bill Items (1)')).toBeVisible();
      await reopened.context().setOffline(true);
      await reopened.goto(`${storefront.origin}/store/reports`);
      await expect(reopened.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
      await reopened.context().setOffline(false);
    } finally { await reopened.close(); }
  } finally {
    await writeFile(swPath, original);
    if (!secondTab.isClosed()) await secondTab.close();
  }
});

async function storefrontPage(context, origin) {
  const page = await context.newPage();
  await page.goto(`${origin}/store/pos`);
  return page;
}
