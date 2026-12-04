import CustomerProfile from '../models/CustomerProfile.js';
import User from '../models/User.js';

export async function customerProfile(user, storeId, { create = false, session } = {}) {
  if (user.role !== 'customer') return null;
  const filter = { userId: user._id, storeId };
  let profile = await CustomerProfile.findOne(filter).session(session || null);
  if (!profile && create) {
    const legacy = String(user.tenantId) === String(storeId);
    profile = await CustomerProfile.findOneAndUpdate(filter, { $setOnInsert: {
      ...filter,
      savedAddresses: legacy ? user.savedAddresses || [] : [],
      favoriteProductIds: legacy ? user.favoriteProductIds || [] : [],
    } }, { upsert: true, new: true, session });
  }
  return profile;
}

export async function hasCustomerStore(user, storeId) {
  if (user?.role !== 'customer') return false;
  if (String(user.tenantId) === String(storeId)) return true;
  return Boolean(await CustomerProfile.exists({ userId: user._id, storeId }));
}

export function scopedCustomer(user, storeId, profile) {
  const result = user.toObject ? user.toObject() : { ...user };
  result.tenantId = storeId;
  result.savedAddresses = profile?.savedAddresses || [];
  result.favoriteProductIds = profile?.favoriteProductIds || [];
  delete result.password;
  delete result.tokenVersion;
  return result;
}

export async function customerIdentityForPhone(phone, password, storeId) {
  const candidates = await User.find({ phone, role: 'customer' }).select('+password +tokenVersion');
  const local = candidates.filter((user) => String(user.tenantId) === String(storeId));
  if (local.length === 1 && await local[0].comparePassword(password)) return { user: local[0] };
  if (local.length > 1 || candidates.length > 1) return { conflict: true };
  const user = candidates[0];
  if (!user || !await user.comparePassword(password)) return {};
  return { user };
}
