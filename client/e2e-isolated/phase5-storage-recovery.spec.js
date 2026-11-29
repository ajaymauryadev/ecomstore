import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

const database = 'smart-kirana-saved-data';
async function seedLegacy(page, origin, keepOpen = false) {
  await page.route('**/__phase5_seed', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Disposable storage seed</title>' }));
  await page.goto(origin + '/__phase5_seed');
  await page.evaluate(async ({ database, keepOpen }) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => {
      for (const name of ['snapshots', 'drafts', 'outbox']) request.result.createObjectStore(name);
    };
    const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const tx = db.transaction(['snapshots', 'drafts', 'outbox'], 'readwrite');
    tx.objectStore('snapshots').put({ schema: 1, queries: {}, provided: {}, fixture: true }, 'fixture-preserved');
    tx.objectStore('drafts').put({ text: 'unsent draft' }, 'fixture-preserved');
    tx.objectStore('outbox').put({ id: 'fixture-op', kind: 'manual', account: 'fixture-account', status: 'pending' }, 'fixture-op');
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    if (keepOpen) window.fixtureBlocker = db;
    else db.close();
  }, { database, keepOpen });
}

const inspect = page => page.evaluate(async database => {
  const request = indexedDB.open(database);
  const db = await new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  try {
    const tx = db.transaction(['snapshots', 'drafts', 'outbox'], 'readonly');
    const snapshot = tx.objectStore('snapshots').get('fixture-preserved');
    const draft = tx.objectStore('drafts').get('fixture-preserved');
    const outbox = tx.objectStore('outbox').get('fixture-op');
    const snapshots = tx.objectStore('snapshots').getAll();
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    return { version: db.version, stores: [...db.objectStoreNames], snapshot: snapshot.result, draft: draft.result, outbox: outbox.result, snapshots: snapshots.result };
  } finally { db.close(); }
}, database);

test('a native version-one database upgrades without losing drafts, snapshots or pending manual work', async ({ page, storefront }) => {
  await storefront.seedStore('phase5-migrate');
  await seedLegacy(page, storefront.origin);
  await page.goto(storefront.origin + '/s/phase5-migrate');
  await expect(page.getByText('Pickup Test Rice', { exact: true }).first()).toBeVisible();
  await expect.poll(async () => (await inspect(page)).version).toBe(2);
  const data = await inspect(page);
  expect(data.stores).toEqual(['drafts', 'identity', 'outbox', 'snapshots']);
  expect(data.snapshot.fixture).toBe(true);
  expect(data.draft).toEqual({ text: 'unsent draft' });
  expect(data.outbox.status).toBe('pending');
});

test('blocked upgrade keeps public browsing usable and recovers persistence after the older tab closes', async ({ page, storefront }) => {
  test.setTimeout(90000);
  await storefront.seedStore('phase5-blocked');
  const blocker = await page.context().newPage();
  await seedLegacy(blocker, storefront.origin, true);
  await page.addInitScript(() => {
    window.blockedStorageOpens = 0;
    const nativeOpen = indexedDB.open.bind(indexedDB);
    indexedDB.open = (...args) => {
      const request = nativeOpen(...args);
      request.addEventListener('blocked', () => { window.blockedStorageOpens++; });
      return request;
    };
  });
  try {
    await page.goto(storefront.origin + '/s/phase5-blocked');
    await expect(page.getByText('Pickup Test Rice', { exact: true }).first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.blockedStorageOpens)).toBeGreaterThan(0);
    await expect(page.locator('.customer-store-note')).toContainText('Device storage unavailable');
    await blocker.evaluate(() => window.fixtureBlocker.close());
    await blocker.close();
    await page.getByRole('textbox', { name: 'Search store products' }).fill('Rice');
    await expect(page).toHaveURL(/q=Rice/);
    await expect(page.getByText('Pickup Test Rice', { exact: true }).first()).toBeVisible();
    await expect.poll(async () => (await inspect(page)).snapshots.some(value => Object.keys(value.queries ?? {}).length > 0)).toBe(true);
    expect((await inspect(page)).draft).toEqual({ text: 'unsent draft' });
    expect((await inspect(page)).outbox.status).toBe('pending');
  } finally { if (!blocker.isClosed()) await blocker.close(); }
});

test('snapshot quota failure keeps the previous download and pending work intact and a later write recovers', async ({ page, storefront }) => {
  await storefront.seedStore('phase5-quota');
  await seedLegacy(page, storefront.origin);
  await page.addInitScript(() => {
    window.failSnapshots = false; window.failedSnapshotWrites = 0;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'snapshots' && window.failSnapshots) {
        window.failedSnapshotWrites++;
        throw new DOMException('Injected fixture quota', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });
  await page.goto(storefront.origin + '/s/phase5-quota');
  await expect(page.getByText('Pickup Test Rice', { exact: true }).first()).toBeVisible();
  await expect.poll(async () => (await inspect(page)).snapshots.some(value => Object.keys(value.queries ?? {}).length > 0)).toBe(true);
  const before = await inspect(page);
  await page.evaluate(() => { window.failSnapshots = true; });
  await page.getByRole('textbox', { name: 'Search store products' }).fill('Rice');
  await expect(page).toHaveURL(/q=Rice/);
  await expect.poll(() => page.evaluate(() => window.failedSnapshotWrites)).toBeGreaterThan(0);
  await expect(page.locator('.customer-store-note')).toContainText('Device storage unavailable');
  expect((await inspect(page)).snapshots).toEqual(before.snapshots);
  await page.evaluate(() => { window.failSnapshots = false; });
  await page.getByRole('textbox', { name: 'Search store products' }).fill('Pickup');
  await expect(page).toHaveURL(/q=Pickup/);
  await expect.poll(async () => JSON.stringify((await inspect(page)).snapshots)).not.toBe(JSON.stringify(before.snapshots));
  expect((await inspect(page)).draft).toEqual({ text: 'unsent draft' });
  expect((await inspect(page)).outbox.status).toBe('pending');
});
