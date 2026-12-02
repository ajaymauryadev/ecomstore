import Organization from '../models/Organization.js';

const denied = (reason, status = 403) => ({ allowed: false, reason, status });
const allowed = () => ({ allowed: true });

export function evaluateStorePolicy(store, { organization = null, activity = 'write', module = null, now = new Date() } = {}) {
  if (!store) return denied('Store not found.', 404);
  if (store.isActive === false || (store.administrativeStatus ?? 'active') !== 'active') {
    return denied('Store is administratively unavailable.');
  }
  if (store.organizationId && (!organization || organization.status !== 'active')) {
    return denied('Organization is suspended.');
  }

  const modules = store.moduleSettings?.enabledModules;
  if (module && Array.isArray(modules) &&
      !(Array.isArray(module) ? module.some((entry) => modules.includes(entry)) : modules.includes(module))) {
    return denied('Store module is unavailable.');
  }
  if (activity === 'read' || activity === 'export' || activity === 'service' || activity === 'socket') return allowed();

  const subscription = store.subscription;
  if (!subscription?.isActive) return denied('Store subscription is inactive.', 402);
  const lifetime = subscription.lifetimeFree === true && subscription.plan === 'lifetime_free' &&
    subscription.expiresAt == null;
  if (!lifetime && (!subscription.expiresAt || new Date(subscription.expiresAt) <= now)) {
    return denied('Store subscription expired.', 402);
  }
  if (activity === 'browse' || activity === 'order') {
    if (store.publicStorefrontEnabled === false ||
        (Array.isArray(modules) && !modules.includes('storefront'))) {
      return denied('Public storefront is unavailable.', 404);
    }
  }
  if (activity === 'order' && (store.onlineOrderingEnabled === false ||
      store.settings?.allowCustomerOrders === false || store.orderSettings?.isAcceptingOrders === false)) {
    return denied('Online ordering is unavailable.');
  }
  return allowed();
}

const MODULE_BY_ROUTE = Object.freeze({
  products: 'inventory', categories: 'inventory', inventory: 'inventory',
  pos: 'pos', purchases: 'purchases', suppliers: 'suppliers',
  packing: 'packing', delivery: 'packing', returns: 'returns',
  'daily-closing': 'daily_closing', expenses: 'accounting', salary: 'accounting',
  udhar: 'accounting', reports: 'reports', coupons: 'coupons', offers: 'offers',
  upload: ['inventory', 'offers', 'storefront'],
});

export function businessRequestPolicy(req) {
  const path = req.originalUrl.split('?')[0].replace(/^\/api\/v1\//, '');
  const root = path.split('/')[0];
  const module = MODULE_BY_ROUTE[root] ?? null;
  if (root === 'backup') return { activity: 'export', module: null };
  if (req.method === 'GET' || req.method === 'HEAD') return { activity: 'read', module };
  if (root === 'pos' && /^pos\/order\/?$/.test(path) && req.get('Idempotency-Key')) {
    return { activity: 'service', module };
  }
  if (root === 'notifications' || root === 'packing' || root === 'delivery' || root === 'returns' ||
      /^storefront\/[^/]+\/admin\/orders\/[^/]+\//.test(path)) {
    return { activity: 'service', module };
  }
  return { activity: 'write', module };
}

export function permissionModule(permission) {
  const root = permission.split('.')[0];
  return ({ products: 'inventory', categories: 'inventory', inventory: 'inventory',
    pos: 'pos', purchases: 'purchases', suppliers: 'suppliers', packing: 'packing',
    delivery: 'packing', returns: 'returns', daily_closing: 'daily_closing',
    accounting: 'accounting', salary: 'accounting', reports: 'reports',
    coupons: 'coupons', offers: 'offers' })[root] ?? null;
}

export async function evaluateStoredPolicy(store, options = {}) {
  const organization = store?.organizationId
    ? await Organization.findById(store.organizationId).select('status').lean() : null;
  return evaluateStorePolicy(store, { ...options, organization });
}
