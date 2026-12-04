import SyncRevision from '../models/SyncRevision.js';

export const revisionScope = (tenantId) => tenantId ? `tenant:${tenantId}` : 'platform';

// The platform views show stores, users, plans and per-store orders/products.
// Accounting-only and marketing writes do not change those views.
export function affectsPlatformViews(pathname) {
  const path = pathname.replace(/^\/api\/v1\//, '');
  return /^(?:super-admin|stores|users|plans|auth\/store-requests|products|inventory|categories|pos|purchases|returns|packing|delivery)(?:\/|$)/.test(path) ||
    /^storefront\/[^/]+\/(?:admin\/)?orders(?:\/|$)/.test(path);
}

export function incrementSyncRevision(scope, tags, { session } = {}) {
  const increments = Object.fromEntries(tags.map((tag) => [`versions.${tag}`, 1]));
  return SyncRevision.updateOne({ _id: scope }, { $inc: { revision: 1, ...increments } }, { upsert: true, session });
}

export const recordTenantChange = (tenantId, tags, session) =>
  incrementSyncRevision(revisionScope(tenantId), tags, { session });
