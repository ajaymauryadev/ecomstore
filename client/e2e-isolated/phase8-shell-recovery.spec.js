import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { expect } from '@playwright/test';
import { offlineShellPlugin } from '../offlineShellPlugin.js';
import { test } from './storefront-fixture.js';

test('public-only update repairs a reused chunk and waits for both tabs before offline activation', async ({ page, storefront }) => {
  test.setTimeout(120000);
  test.skip(process.env.STOREFRONT_PRODUCTION !== 'true');
  const dist = resolve('dist');
  const workerPath = join(dist, 'sw.js'), cssPath = join(dist, 'startup.css');
  const original = await readFile(workerPath, 'utf8'), css = await readFile(cssPath, 'utf8');
  const publicDir = await mkdtemp(join(tmpdir(), 'phase8-browser-public-'));
  const publicFiles = ['startup.css', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png'];
  try {
    const manifest = JSON.parse(original.match(/const PRECACHE = (\[[^;]+\]);/)[1]);
    const bundle = {};
    for (const path of manifest) {
      const name = path.slice(1), source = await readFile(join(dist, name));
      if (publicFiles.includes(name)) await writeFile(join(publicDir, name), source);
      else bundle[name] = { source, isEntry: true };
    }
    // Keep the complete production manifest and every app chunk identical.
    // Only a public CSS file changes between these two generated workers.
    const worker = () => {
      let source;
      const plugin = offlineShellPlugin();
      plugin.configResolved({ publicDir });
      plugin.generateBundle.call({ emitFile: asset => { source = asset.source; } }, {}, bundle);
      return source;
    };
    const before = worker();
    await writeFile(workerPath, before);
    await page.goto(storefront.origin + '/login');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const oldNames = await page.evaluate(() => caches.keys());
    const second = await page.context().newPage();
    await second.goto(storefront.origin + '/register');
    const chunk = manifest.find(path => /\/Register-.*\.js$/.test(path));
    expect(chunk).toBeTruthy();
    await page.evaluate(async ({ name, chunk }) => {
      const cache = await caches.open(name);
      await cache.put(chunk, new Response('<html>stale failed deployment</html>', { headers: { 'content-type': 'text/html' } }));
    }, { name: oldNames.find(name => name.startsWith('kirana-shell-')), chunk });
    const updatedCss = css + '\n:root { --phase8-public-version: 2; }\n';
    await writeFile(join(publicDir, 'startup.css'), updatedCss);
    const after = worker();
    expect(after).not.toBe(before);
    const newName = after.match(/const SHELL = '([^']+)'/)[1];
    await writeFile(cssPath, updatedCss);
    await writeFile(workerPath, after);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting)), { timeout: 30000 }).toBe(true);
    const candidate = await page.evaluate(async ({ name, chunk }) => {
      const cache = await caches.open(name);
      return { css: await (await cache.match('/startup.css')).text(),
        chunkType: (await cache.match(chunk)).headers.get('content-type'), chunk: await (await cache.match(chunk)).text() };
    }, { name: newName, chunk });
    expect(candidate.css).toBe(updatedCss);
    expect(candidate.chunkType).toMatch(/javascript/);
    expect(candidate.chunk).not.toContain('stale failed deployment');
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
    await expect(second.getByRole('button', { name: /create store/i })).toBeVisible();
    const context = page.context();
    await second.close();
    expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))).toBe(true);
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(storefront.origin + '/login');
    await expect.poll(() => reopened.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(storefront.origin + '/sw.js');
    await expect.poll(() => reopened.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration()).waiting))).toBe(false);
    expect(await reopened.evaluate(() => caches.keys())).toEqual([...oldNames, newName]);
    await context.setOffline(true);
    await reopened.goto(storefront.origin + '/register');
    await expect(reopened.getByRole('button', { name: /create store/i })).toBeVisible();
    expect(await reopened.evaluate(async () => (await (await caches.open((await caches.keys()).at(-1))).match('/startup.css')).text())).toBe(updatedCss);
  } finally {
    await writeFile(workerPath, original);
    await writeFile(cssPath, css);
    await rm(publicDir, { recursive: true, force: true });
  }
});
