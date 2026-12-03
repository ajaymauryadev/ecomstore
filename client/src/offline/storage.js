// Business data deliberately lives outside the service worker's public asset cache.
import { diagnosticsEnabled, recordDuration } from '../diagnostics/performance';
const DATABASE = 'smart-kirana-saved-data';
const VERSION = 2;
let database;

async function open() {
  if (!globalThis.indexedDB) throw new Error('Offline storage is unavailable in this browser.');
  const started = diagnosticsEnabled() ? performance.now() : null;
  if (!database) {
    let rejected = false;
    // Defer opening until the cached promise is assigned. A synchronous browser
    // security error must clear that promise too, so a later retry can recover.
    const opening = Promise.resolve().then(() => new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, VERSION);
      const fail = (error) => { rejected = true; reject(error); };
      request.onupgradeneeded = () => {
        if (rejected) { request.transaction.abort(); return; }
        for (const name of ['snapshots', 'drafts', 'identity', 'outbox']) {
          if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name);
        }
      };
      request.onsuccess = () => {
        const connection = request.result;
        // An onblocked rejection cannot cancel the native open request. If it
        // later succeeds, never retain its otherwise unreachable connection.
        if (rejected) { connection.close(); return; }
        const forget = () => { if (database === opening) database = undefined; };
        connection.onversionchange = () => { connection.close(); forget(); };
        connection.onclose = forget;
        resolve(connection);
      };
      request.onerror = () => fail(request.error);
      request.onblocked = () => fail(new Error('Close older app tabs to update offline storage.'));
    }));
    database = opening;
    void opening.catch(() => { if (database === opening) database = undefined; });
  }
  try { return await database; }
  finally { if (started !== null) recordDuration('idb.openWait', performance.now() - started); }
}

export async function storageRequest(store, mode, operation) {
  const started = diagnosticsEnabled() ? performance.now() : null;
  const db = await open();
  try { return await new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    let request;
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onerror = () => reject(transaction.error || request?.error);
    transaction.onabort = () => reject(transaction.error || new Error('Saving offline data was interrupted.'));
    try { request = operation(transaction.objectStore(store)); }
    catch (error) {
      // Rejecting a JS callback does not abort IndexedDB. Roll back every write
      // already scheduled by that callback before reporting a failed save.
      try { transaction.abort(); } catch { /* Already inactive/aborted. */ }
      reject(error);
    }
  }); }
  finally { if (started !== null) recordDuration(`idb.${mode}`, performance.now() - started); }
}

export const savedStorage = {
  get: (store, key) => storageRequest(store, 'readonly', (table) => table.get(key)),
  put: (store, key, value) => storageRequest(store, 'readwrite', (table) => table.put(value, key)),
  delete: (store, key) => storageRequest(store, 'readwrite', (table) => table.delete(key)),
  all: (store) => storageRequest(store, 'readonly', (table) => table.getAll()),
};

export const SNAPSHOT_SCHEMA = 1;
export const MAX_SAVED_QUERIES = 240;
export const MAX_SNAPSHOT_BYTES = 20 * 1024 * 1024;
export const OFFLINE_ACCESS_MS = 12 * 60 * 60 * 1000;

const LOGOUT_MARKER = 'smart-kirana-pending-logout';
export function readPendingLogoutMarker() {
  try { return globalThis.localStorage?.getItem(LOGOUT_MARKER) === '1'; }
  catch { return false; }
}
export function writePendingLogoutMarker(pending) {
  try {
    if (pending) globalThis.localStorage?.setItem(LOGOUT_MARKER, '1');
    else globalThis.localStorage?.removeItem(LOGOUT_MARKER);
  } catch { /* IndexedDB remains the durable fallback. */ }
}

export function accountScope(auth) {
  return JSON.stringify([
    auth?.user?._id ?? 'guest', auth?.user?.role ?? 'public',
    auth?.user?.tenantId?._id ?? auth?.user?.tenantId ?? null,
    auth?.store?._id ?? auth?.store?.slug ?? null,
    [...(auth?.user?.permissions ?? [])].sort(), auth?.user?.isActive ?? true,
  ]);
}

export function canSaveQuery(query, auth) {
  if (query.data === undefined || !query.fulfilledTimeStamp || ['getMe', 'getSyncRevision'].includes(query.endpointName)) return false;
  if (query.endpointName === 'getSupportAccessLogs') return false;
  // Guest tracking is authorized by a tab-scoped secret; never persist it as public catalog data.
  if (!auth.user && !['getStorefrontInfo', 'getPublicProducts', 'getPublicProduct', 'getPublicCategories', 'getCartProducts'].includes(query.endpointName)) return false;
  const status = query.error?.status;
  return !(typeof status === 'number' && status >= 400 && status < 500 && ![408, 429].includes(status));
}

// RTK uses immutable query entries. Reuse their measured size across saves;
// weak keys release the measurement when eviction releases the query entry.
const snapshotEntries = new WeakMap();
function snapshotEntry(query) {
  let entry = snapshotEntries.get(query);
  if (!entry) {
    const supportEvent = (record) => /^Support /.test(record?.description || '');
    const withoutSupportAccess = (store) => {
      if (!store || typeof store !== 'object') return store;
      const { supportAccess: _supportAccess, ...safeStore } = store;
      void _supportAccess;
      return safeStore;
    };
    const data = query.endpointName === 'getStoreDetail'
      ? { ...query.data, data: { ...query.data.data,
        store: withoutSupportAccess(query.data.data?.store),
        recentAudit: (query.data.data?.recentAudit || []).filter((record) => !supportEvent(record)) } }
      : query.endpointName === 'getSAAuditLogs'
        ? { ...query.data, data: (query.data.data || []).filter((record) => !supportEvent(record)) }
        : query.endpointName === 'getSAStores'
          ? { ...query.data, data: (query.data.data || []).map(withoutSupportAccess) }
          : query.endpointName === 'getSystemStats'
            ? { ...query.data, data: { ...query.data.data,
              recentStores: (query.data.data?.recentStores || []).map(withoutSupportAccess) } }
        : query.data;
    const saved = {
      endpointName: query.endpointName, originalArgs: query.originalArgs,
      data, fulfilledTimeStamp: query.fulfilledTimeStamp,
      requestId: query.requestId, status: 'fulfilled',
    };
    entry = { saved, size: JSON.stringify(saved).length * 2 };
    snapshotEntries.set(query, entry);
  }
  return entry;
}

export function businessSnapshot(state) {
  const queries = {};
  let bytes = 0;
  let count = 0;
  for (const [key, query] of Object.entries(state.api.queries)
    .filter(([, value]) => canSaveQuery(value, state.auth))
    .sort((a, b) => b[1].fulfilledTimeStamp - a[1].fulfilledTimeStamp)) {
    const { saved, size } = snapshotEntry(query);
    if (count >= MAX_SAVED_QUERIES || bytes + size > MAX_SNAPSHOT_BYTES) continue;
    queries[key] = saved;
    count++;
    bytes += size;
  }
  // Retain tag indexes only for retained queries. No mutations, credentials or headers.
  const provided = JSON.parse(JSON.stringify(state.api.provided));
  if (provided.tags) {
    for (const ids of Object.values(provided.tags)) {
      for (const id of Object.keys(ids)) ids[id] = ids[id].filter((key) => queries[key]);
    }
    if (provided.keys) for (const key of Object.keys(provided.keys)) if (!queries[key]) delete provided.keys[key];
  }
  const omitted = Object.values(state.api.queries).filter((query) => canSaveQuery(query, state.auth)).length - Object.keys(queries).length;
  return { schema: SNAPSHOT_SCHEMA, queries, provided, mutations: {}, omitted, supportSanitized: true };
}
