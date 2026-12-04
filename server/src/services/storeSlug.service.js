import Store from '../models/Store.js';
import StoreSlug from '../models/StoreSlug.js';
import { AppError } from '../utils/AppError.js';

export const RESERVED_STORE_SLUGS = new Set([
  'dashboard', 'my-stores', 'pos', 'products', 'categories', 'suppliers',
  'purchases', 'inventory', 'orders', 'packing', 'deliveries', 'staff-activity',
  'staff', 'daily-closing', 'returns', 'udhar', 'expenses', 'salary',
  'supplier-payments', 'profit-loss', 'reports', 'sales', 'coupons', 'offers',
  'settings', 'notifications', 'backup', 'audit-logs', 'new', 'low-stock',
  'ledger', 'work', 'owner', 'store', 'super-admin', 'auth', 'account',
  'cart', 'checkout', 'search', 'favourites', 'subscriptions', 'store-requests',
]);

export const validNewStoreSlug = (slug) =>
  typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) &&
  slug.length >= 3 && slug.length <= 50 && !RESERVED_STORE_SLUGS.has(slug);

export function requireNewStoreSlug(slug) {
  if (!validNewStoreSlug(slug)) {
    throw new AppError('Store slug must use 3–50 lowercase letters or numbers with single hyphens, and cannot be a reserved route.', 400);
  }
  return slug;
}

export const publicStorePath = (slug) =>
  `${RESERVED_STORE_SLUGS.has(slug) ? '/s' : '/store'}/${encodeURIComponent(slug)}`;

export async function claimStoreSlug(slug, storeId, session) {
  requireNewStoreSlug(slug);
  const existing = await Store.findOne({ slug }).select('_id').session(session);
  if ((existing && String(existing._id) !== String(storeId)) || await StoreSlug.exists({ slug }).session(session)) {
    throw new AppError('Store slug is already in use.', 409);
  }
  await StoreSlug.create([{ slug, storeId }], { session });
}
