import { expect, test } from 'vitest';
import { businessSnapshot, MAX_SAVED_QUERIES, MAX_SNAPSHOT_BYTES } from './storage';

const entry = (i, extra = {}) => ({ endpointName: 'getPublicProducts', originalArgs: { page: i }, data: ['Rice'],
  fulfilledTimeStamp: 1000 + i, requestId: String(i), status: 'fulfilled', ...extra });
const stateFor = queries => ({ auth: {}, api: { queries, provided: {
  tags: { Product: { LIST: Object.keys(queries) } },
  keys: Object.fromEntries(Object.keys(queries).map(key => [key, [{ type: 'Product', id: 'LIST' }]])),
} }, drafts: { private: 'must stay separate' }, outbox: { private: 'pending work' } });

test('the existing 240-key budget retains newest successful keys and trims only their tag indexes', () => {
  const queries = Object.fromEntries(Array.from({ length: 241 }, (_, i) => ['filter-' + i, entry(i)]));
  const state = stateFor(queries);
  const snapshot = businessSnapshot(state);
  expect(Object.keys(snapshot.queries)).toHaveLength(MAX_SAVED_QUERIES);
  expect(snapshot.omitted).toBe(1);
  expect(snapshot.queries['filter-0']).toBeUndefined();
  expect(snapshot.queries['filter-240'].originalArgs).toEqual({ page: 240 });
  expect(snapshot.provided.tags.Product.LIST).not.toContain('filter-0');
  expect(snapshot.provided.keys['filter-0']).toBeUndefined();
  expect(state.api.provided.tags.Product.LIST).toHaveLength(241);
  expect(snapshot).not.toHaveProperty('drafts');
  expect(snapshot).not.toHaveProperty('outbox');
});

test('an oversized read does not evict small useful reads or exceed the existing byte budget', () => {
  const snapshot = businessSnapshot(stateFor({ oversized: entry(2, { data: 'x'.repeat(MAX_SNAPSHOT_BYTES / 2 + 1) }), small: entry(1) }));
  expect(Object.keys(snapshot.queries)).toEqual(['small']);
  expect(snapshot.omitted).toBe(1);
  expect(JSON.stringify(snapshot.queries).length * 2).toBeLessThan(MAX_SNAPSHOT_BYTES);
});

test('guest snapshots exclude private and authorization-rejected reads while retaining retryable saved reads', () => {
  const snapshot = businessSnapshot(stateFor({
    public: entry(1), private: entry(2, { endpointName: 'getAdminOrders' }),
    proof: entry(3, { endpointName: 'getCustomerOrder' }), denied: entry(4, { error: { status: 403 } }),
    failed: entry(5, { status: 'rejected', error: { status: 503 } }),
    identity: entry(6, { endpointName: 'getMe' }), revision: entry(7, { endpointName: 'getSyncRevision' }),
  }));
  expect(Object.keys(snapshot.queries).sort()).toEqual(['failed', 'public']);
});

test('support grants and access history never enter offline snapshots', () => {
  const state = stateFor({
    support: entry(1, { endpointName: 'getSupportAccessLogs', data: { data: { grantHistory: [{ description: 'Support grant issued' }] } } }),
    detail: entry(2, { endpointName: 'getStoreDetail', data: { data: { store: { name: 'Store A', supportAccess: [{ reason: 'Private' }] }, recentAudit: [
      { description: 'Support read products' }, { description: 'Store updated' },
    ] } } }),
    audit: entry(3, { endpointName: 'getSAAuditLogs', data: { data: [
      { description: 'Support grant revoked' }, { description: 'Plan changed' },
    ] } }),
    stores: entry(4, { endpointName: 'getSAStores', data: { data: [{ name: 'Store A', supportAccess: [{ reason: 'Private' }] }] } }),
  });
  state.auth.user = { role: 'super_admin' };
  const snapshot = businessSnapshot(state);
  expect(snapshot.queries.support).toBeUndefined();
  expect(snapshot.queries.detail.data.data.recentAudit).toEqual([{ description: 'Store updated' }]);
  expect(snapshot.queries.detail.data.data.store).toEqual({ name: 'Store A' });
  expect(snapshot.queries.audit.data.data).toEqual([{ description: 'Plan changed' }]);
  expect(snapshot.queries.stores.data.data).toEqual([{ name: 'Store A' }]);
});

test('immutable saved entries are reused, while a changed response keeps its new data and timestamp', () => {
  const state = stateFor({ rice: entry(1) });
  const original = businessSnapshot(state).queries.rice;
  expect(businessSnapshot(state).queries.rice).toBe(original);
  const next = businessSnapshot({ ...state, api: { ...state.api, queries: { rice: entry(2, { data: ['New rice'] }) } } }).queries.rice;
  expect(next).not.toBe(original);
  expect(next.data).toEqual(['New rice']);
  expect(next.fulfilledTimeStamp).toBe(1002);
});
