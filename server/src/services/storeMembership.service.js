import Organization from '../models/Organization.js';
import StoreMembership from '../models/StoreMembership.js';
import Store from '../models/Store.js';

const OPERATOR_ROLES = new Set(['store_owner', 'staff', 'packer', 'delivery']);

export async function hasCurrentStoreAccess(user, store, session) {
  if (!user || !store?._id || !OPERATOR_ROLES.has(user.role)) return false;
  if (!store.organizationId) {
    // Legacy stores without an organization cannot be selected through a
    // sibling relationship. Keep their original account binding only.
    return String(user.tenantId || '') === String(store._id) &&
      (user.role !== 'store_owner' || !store.ownerId || String(store.ownerId) === String(user._id));
  }
  const [organization, membership] = await Promise.all([
    Organization.findOne({ _id: store.organizationId, status: 'active' }).session(session),
    StoreMembership.exists({
      userId: user._id, storeId: store._id, organizationId: store.organizationId,
      role: user.role, isActive: true,
    }).session(session),
  ]);
  return Boolean(organization && membership);
}

export async function authorizedStore(user, storeId, session) {
  if (!storeId || !OPERATOR_ROLES.has(user?.role)) return null;
  const store = await Store.findById(storeId).session(session);
  return await hasCurrentStoreAccess(user, store, session) ? store : null;
}

export async function scopeUserToStore(user, store, session) {
  if (!store || String(user.tenantId || '') === String(store._id) ||
      user.role === 'store_owner' || user.role === 'customer') return user;
  const membership = await StoreMembership.findOne({ userId: user._id, storeId: store._id,
    organizationId: store.organizationId, role: user.role, isActive: true })
    .select('permissions').session(session);
  user.permissions = membership?.permissions ?? [];
  return user;
}
