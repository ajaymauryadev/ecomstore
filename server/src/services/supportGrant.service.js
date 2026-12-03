import SupportGrant from '../models/SupportGrant.js';
import Store from '../models/Store.js';
import { evaluateStoredPolicy } from './storePolicy.service.js';

// Each write scope names one HTTP operation and one resource shape. No wildcard scopes.
export const SUPPORT_WRITE_OPERATIONS = Object.freeze({
  'products.create': ['POST', /^\/api\/v1\/products\/?$/],
  'products.edit': ['PUT', /^\/api\/v1\/products\/[a-f\d]{24}\/?$/i],
  'categories.manage': ['PUT', /^\/api\/v1\/categories\/[a-f\d]{24}\/?$/i],
  'settings.manage': ['PATCH', /^\/api\/v1\/stores\/mine\/?$/],
});

export function supportWriteOperation(req) {
  const path = req.originalUrl.split('?')[0];
  return Object.entries(SUPPORT_WRITE_OPERATIONS)
    .find(([, [method, pattern]]) => method === req.method && pattern.test(path))?.[0] ?? null;
}

export async function validSupportGrant(adminId, grantId) {
  if (!/^[a-f\d]{24}$/i.test(grantId || '')) return null;
  const grant = await SupportGrant.findOne({ _id: grantId, adminId, revokedAt: null, expiresAt: { $gt: new Date() } });
  if (!grant) return null;
  const store = await Store.findById(grant.storeId);
  if (!store || String(store.organizationId || '') !== String(grant.organizationId || '')) return null;
  if (!(await evaluateStoredPolicy(store, { activity: 'read' })).allowed) return null;
  return { grant, store };
}
