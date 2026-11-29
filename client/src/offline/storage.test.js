import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { IDBFactory, forceCloseDatabase } from 'fake-indexeddb';

const name = 'smart-kirana-saved-data';
let factory, storage, storageRequest, requests, connections;
beforeEach(async () => {
  vi.resetModules();
  factory = new IDBFactory();
  requests = []; connections = [];
  const original = factory.open.bind(factory);
  vi.spyOn(factory, 'open').mockImplementation((...args) => {
    const request = original(...args);
    requests.push(request);
    request.addEventListener('success', () => connections.push(request.result));
    return request;
  });
  vi.stubGlobal('indexedDB', factory);
  ({ savedStorage: storage, storageRequest } = await import('./storage'));
});
afterEach(() => {
  for (const db of connections) { try { forceCloseDatabase(db); } catch { /* Already closed. */ } }
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

const rawOpen = (version, upgrade) => new Promise((resolve, reject) => {
  const request = factory.open(name, version);
  request.onupgradeneeded = () => upgrade?.(request.result);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const rawPut = (db, table, key, value) => new Promise((resolve, reject) => {
  const tx = db.transaction(table, 'readwrite');
  tx.objectStore(table).put(value, key);
  tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
});

test('version-one upgrade retains drafts and snapshots while adding identity and outbox stores', async () => {
  const legacy = await rawOpen(1, db => { db.createObjectStore('snapshots'); db.createObjectStore('drafts'); });
  const draft = { cart: [{ productId: 'rice', qty: 2 }], filter: 'grains' };
  const snapshot = { schema: 1, queries: { rice: { data: [1, 2] } }, provided: {} };
  await rawPut(legacy, 'drafts', 'tenant-a', draft);
  await rawPut(legacy, 'snapshots', 'tenant-a', snapshot);
  legacy.close();
  expect(await storage.get('drafts', 'tenant-a')).toEqual(draft);
  expect(await storage.get('snapshots', 'tenant-a')).toEqual(snapshot);
  await storage.put('outbox', 'op-a', { status: 'pending', account: 'tenant-a' });
  expect(await storage.get('outbox', 'op-a')).toEqual({ status: 'pending', account: 'tenant-a' });
  expect(await storage.get('drafts', 'tenant-b')).toBeUndefined();
});

test('a blocked open reports the problem and closes its connection if it succeeds after rejection', async () => {
  const blocker = await rawOpen(1, db => db.createObjectStore('drafts'));
  await expect(storage.get('drafts', 'scope')).rejects.toThrow('Close older app tabs');
  const rejectedRequest = requests[1];
  blocker.close();
  await waitFor(() => expect(rejectedRequest.readyState).toBe('done'));
  expect(() => rejectedRequest.result.transaction('drafts')).toThrow();
  expect(await storage.get('drafts', 'scope')).toBeUndefined();
});

test('an unexpectedly closed database reopens without losing a pending draft or outbox item', async () => {
  await storage.put('drafts', 'scope', { typed: 'keep me' });
  await storage.put('outbox', 'op', { status: 'pending' });
  forceCloseDatabase(connections[0]);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(await storage.get('drafts', 'scope')).toEqual({ typed: 'keep me' });
  expect(await storage.get('outbox', 'op')).toEqual({ status: 'pending' });
  expect(factory.open).toHaveBeenCalledTimes(2);
});

test('versionchange closes the old connection and refuses an unsupported future database without deleting data', async () => {
  await storage.put('drafts', 'scope', { text: 'future-safe' });
  const upgraded = await rawOpen(3);
  upgraded.close();
  await expect(storage.get('drafts', 'scope')).rejects.toMatchObject({ name: 'VersionError' });
  const future = await rawOpen(3);
  const tx = future.transaction('drafts', 'readonly');
  const request = tx.objectStore('drafts').get('scope');
  await new Promise(resolve => { tx.oncomplete = resolve; });
  expect(request.result).toEqual({ text: 'future-safe' });
});

test('throwing after scheduling a write aborts it and preserves the last confirmed draft', async () => {
  await storage.put('drafts', 'scope', { text: 'confirmed' });
  await expect(storageRequest('drafts', 'readwrite', table => {
    table.put({ text: 'must not commit' }, 'scope');
    throw new Error('Interrupted preparation');
  })).rejects.toThrow('Interrupted preparation');
  expect(await storage.get('drafts', 'scope')).toEqual({ text: 'confirmed' });
});

test('a transaction abort rejects the save, preserves the old snapshot and permits retry', async () => {
  await storage.put('snapshots', 'scope', { value: 'confirmed' });
  await expect(storageRequest('snapshots', 'readwrite', table => {
    const request = table.put({ value: 'failed' }, 'scope');
    request.onsuccess = () => table.transaction.abort();
    return request;
  })).rejects.toThrow();
  expect(await storage.get('snapshots', 'scope')).toEqual({ value: 'confirmed' });
  await storage.put('snapshots', 'scope', { value: 'retried' });
  expect(await storage.get('snapshots', 'scope')).toEqual({ value: 'retried' });
});

test('a synchronous quota failure preserves the previous snapshot and outbox and permits retry', async () => {
  await storage.put('snapshots', 'scope', { value: 'confirmed' });
  await storage.put('outbox', 'op', { status: 'pending' });
  await expect(storageRequest('snapshots', 'readwrite', table => {
    table.put({ value: 'must roll back' }, 'scope');
    throw new DOMException('Storage budget exhausted', 'QuotaExceededError');
  })).rejects.toMatchObject({ name: 'QuotaExceededError' });
  expect(await storage.get('snapshots', 'scope')).toEqual({ value: 'confirmed' });
  expect(await storage.get('outbox', 'op')).toEqual({ status: 'pending' });
  await storage.put('snapshots', 'scope', { value: 'retried' });
  expect(await storage.get('snapshots', 'scope')).toEqual({ value: 'retried' });
});

test('missing IndexedDB and synchronous open errors are recoverable without discarding records', async () => {
  vi.stubGlobal('indexedDB', undefined);
  await expect(storage.get('drafts', 'scope')).rejects.toThrow('unavailable');
  vi.stubGlobal('indexedDB', factory);
  factory.open.mockImplementationOnce(() => { throw new DOMException('Denied', 'SecurityError'); });
  await expect(storage.get('drafts', 'scope')).rejects.toMatchObject({ name: 'SecurityError' });
  await storage.put('drafts', 'scope', { text: 'retry' });
  expect(await storage.get('drafts', 'scope')).toEqual({ text: 'retry' });
});
