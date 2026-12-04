import Organization from '../models/Organization.js';
import Store from '../models/Store.js';
import { claimStoreSlug, requireNewStoreSlug } from './storeSlug.service.js';
import StoreMembership from '../models/StoreMembership.js';
import StoreRequest from '../models/StoreRequest.js';
import Plan from '../models/Plan.js';
import { AppError } from '../utils/AppError.js';
import { runInTransaction } from '../utils/transaction.js';
import { logAudit } from './audit.service.js';
import { notify } from './notification.service.js';

export const STORE_MODULES = ['pos', 'inventory', 'purchases', 'suppliers', 'packing', 'returns',
  'daily_closing', 'accounting', 'reports', 'storefront', 'coupons', 'offers'];

// Every slot-changing operation writes this organization document in its transaction.
// MongoDB retries one conflicting transaction against a fresh snapshot.
export async function lockOrganization(organizationId, session) {
  const organization = await Organization.findOneAndUpdate({ _id: organizationId, status: 'active' },
    { $inc: { provisioningVersion: 1 } }, { new: true, session });
  if (!organization) throw new AppError('Active organization not found.', 404);
  return organization;
}

export async function provisionStore({ organizationId, ownerUserId, storeName, storeSlug, address,
  contact, plan = 'trial', enabledModules, publicStorefrontEnabled = true,
  onlineOrderingEnabled = true, requestId, actor, req }) {
  const result = await runInTransaction(async (session) => {
    let storeRequest;
    if (requestId) {
      storeRequest = await StoreRequest.findOne({ _id: requestId, organizationId, ownerUserId }).session(session);
      if (!storeRequest) throw new AppError('Store request not found.', 404);
      if (storeRequest.status === 'approved') return { store: await Store.findById(storeRequest.storeId).session(session), replayed: true };
      if (storeRequest.status !== 'pending') throw new AppError('Request is no longer pending.', 409);
      storeName = storeRequest.storeName;
      storeSlug = storeRequest.proposedSlug;
      address = storeRequest.address?.toObject?.() ?? storeRequest.address;
      contact = storeRequest.contact?.toObject?.() ?? storeRequest.contact;
    }
    requireNewStoreSlug(storeSlug);
    const organization = await lockOrganization(organizationId, session);
    if (String(organization.ownerUserId) !== String(ownerUserId)) throw new AppError('Owner does not belong to organization.', 403);
    const used = await Store.countDocuments({ organizationId }).session(session);
    if (organization.maxStores != null && used >= organization.maxStores) throw new AppError('Organization store quota is full.', 409);
    if (await Store.exists({ slug: storeSlug }).session(session)) throw new AppError('Store slug is already in use.', 409);
    const planDoc = await Plan.findOne({ name: plan, isActive: true }).session(session);
    const modules = enabledModules ?? planDoc?.modules ?? ['pos', 'inventory', 'storefront'];
    const [store] = await Store.create([{
      name: storeName, slug: storeSlug, ownerId: ownerUserId, organizationId,
      address, contact, publicStorefrontEnabled, onlineOrderingEnabled,
      subscription: { plan, planId: planDoc?._id, isActive: true,
        expiresAt: new Date(Date.now() + (planDoc?.durationDays || 30) * 86400000) },
      moduleSettings: { enabledModules: modules },
      ...(planDoc?.limits ? { limits: planDoc.limits } : {}),
    }], { session });
    await claimStoreSlug(store.slug, store._id, session);
    await StoreMembership.create([{ userId: ownerUserId, storeId: store._id, organizationId,
      role: 'store_owner' }], { session });
    if (storeRequest) {
      storeRequest.status = 'approved';
      storeRequest.storeId = store._id;
      storeRequest.reviewedAt = new Date();
      storeRequest.reviewedBy = actor._id;
      await storeRequest.save({ session });
    }
    await logAudit({ tenantId: store._id, action: 'store_updated', user: actor, req, session,
      description: `Store provisioned for organization ${organizationId}${requestId ? ` from request ${requestId}` : ''}` });
    await notify({ tenantId: organization.primaryStoreId || store._id, userId: ownerUserId,
      role: 'admin', type: 'store_request_approved', title: 'Store request approved',
      body: `${store.name} is ready to open.`, data: { storeId: store._id, requestId }, session });
    return { store, replayed: false };
  }, { req });
  return result;
}
