import User from '../models/User.js';
import CustomerProfile from '../models/CustomerProfile.js';
import Order from '../models/Order.js';

export async function customerIdentityDryRun() {
  const customers = await User.find({ role: 'customer' })
    .select('_id tenantId phone email savedAddresses favoriteProductIds isActive').lean();
  const byPhone = new Map();
  for (const user of customers) {
    if (user.phone) byPhone.set(user.phone, [...(byPhone.get(user.phone) || []), user]);
  }
  const ambiguous = [...byPhone.entries()].filter(([, users]) => users.length > 1)
    .map(([phone, users]) => ({ phone, userIds: users.map((u) => String(u._id)),
      storeIds: users.map((u) => String(u.tenantId || '')),
      reason: 'Same phone does not establish shared identity ownership.' }));
  const profiles = await CustomerProfile.find({}).select('userId storeId').lean();
  const profileKeys = new Set(profiles.map((p) => `${p.userId}:${p.storeId}`));
  const missingStore = customers.filter((u) => !u.tenantId).map((u) => String(u._id));
  const candidates = customers.filter((u) => u.tenantId && !profileKeys.has(`${u._id}:${u.tenantId}`))
    .map((u) => ({ userId: String(u._id), storeId: String(u.tenantId),
      addressCount: u.savedAddresses?.length || 0, favoriteCount: u.favoriteProductIds?.length || 0 }));
  const orderOwners = await Order.aggregate([
    { $match: { customerId: { $ne: null } } },
    { $group: { _id: { customerId: '$customerId', storeId: '$tenantId' }, count: { $sum: 1 } } },
  ]);
  return {
    dryRun: true, scannedCustomers: customers.length, existingProfiles: profiles.length,
    candidateProfiles: candidates, ambiguous, missingStore,
    orderOwnership: orderOwners.map((row) => ({ userId: String(row._id.customerId),
      storeId: String(row._id.storeId), count: row.count })),
    policy: 'No user IDs, order owners, payments, credit, or Udhar records are modified or merged.',
  };
}
