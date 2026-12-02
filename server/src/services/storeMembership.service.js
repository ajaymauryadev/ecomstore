import Organization from '../models/Organization.js';
import StoreMembership from '../models/StoreMembership.js';

const OPERATOR_ROLES = new Set(['store_owner', 'staff', 'packer', 'delivery']);

// Phase 2 keeps the authenticated store fixed to User.tenantId. Memberships
// authorize that store only; they do not enable selection of sibling stores.
export async function hasCurrentStoreAccess(user, store, session) {
  if (!user?.tenantId || !store?._id || String(user.tenantId) !== String(store._id)) return false;
  if (!OPERATOR_ROLES.has(user.role)) return true;
  if (!store.organizationId) {
    return user.role !== 'store_owner' || !store.ownerId || String(store.ownerId) === String(user._id);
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
