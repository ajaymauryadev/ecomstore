import crypto from 'node:crypto';
import Organization from '../models/Organization.js';
import Store from '../models/Store.js';
import StoreSlug from '../models/StoreSlug.js';
import { requireNewStoreSlug } from '../services/storeSlug.service.js';
import StoreRequest from '../models/StoreRequest.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/response.js';
import { runInTransaction } from '../utils/transaction.js';
import { logAudit } from '../services/audit.service.js';
import { notify } from '../services/notification.service.js';
import { provisionStore } from '../services/storeProvisioning.service.js';

const ownerOrganization = async (user, id) => Organization.findOne({ _id: id, ownerUserId: user._id });

export const getOwnerRequests = asyncHandler(async (req, res) => {
  const organizations = await Organization.find({ ownerUserId: req.user._id }).select('_id').lean();
  const requests = await StoreRequest.find({ ownerUserId: req.user._id,
    organizationId: { $in: organizations.map((item) => item._id) } })
    .sort({ createdAt: -1 }).limit(100).lean();
  sendSuccess(res, { requests });
});

export const createOwnerRequest = asyncHandler(async (req, res, next) => {
  requireNewStoreSlug(req.body.proposedSlug);
  const organization = await ownerOrganization(req.user, req.body.organizationId);
  if (!organization || organization.status !== 'active' || !organization.mayRequestStores) {
    return next(new AppError('Additional store requests are not allowed for this organization.', 403));
  }
  const key = req.get('Idempotency-Key') || crypto.randomUUID();
  if (key.length > 128) return next(new AppError('Idempotency key is too long.', 400));
  const existing = await StoreRequest.findOne({ ownerUserId: req.user._id, idempotencyKey: key });
  if (existing) {
    if (String(existing.organizationId) !== String(organization._id) || existing.storeName !== req.body.storeName ||
        existing.proposedSlug !== req.body.proposedSlug) return next(new AppError('Idempotency key was already used for another request.', 409));
    return sendSuccess(res, { request: existing, replayed: true });
  }
  try {
    const request = await runInTransaction(async (session) => {
      if (await Store.exists({ slug: req.body.proposedSlug }).session(session) ||
          await StoreSlug.exists({ slug: req.body.proposedSlug }).session(session)) {
        throw new AppError('Store slug is already in use.', 409);
      }
      const [record] = await StoreRequest.create([{ organizationId: organization._id,
        ownerUserId: req.user._id, storeName: req.body.storeName, proposedSlug: req.body.proposedSlug,
        address: req.body.address, contact: req.body.contact, idempotencyKey: key }], { session });
      await logAudit({ tenantId: organization.primaryStoreId, action: 'store_updated', user: req.user,
        req, session, description: `Additional store requested: ${record._id}` });
      const admins = await User.find({ role: 'super_admin', isActive: true }).select('_id').session(session).lean();
      for (const admin of admins) await notify({ tenantId: organization.primaryStoreId,
        userId: admin._id, role: 'super_admin', type: 'store_request_submitted',
        title: 'New store request', body: `${record.storeName} is awaiting review.`,
        data: { requestId: record._id }, session });
      return record;
    }, { req });
    sendSuccess(res, { request }, 201);
  } catch (error) {
    if (error.code === 11000) {
      const record = await StoreRequest.findOne({ ownerUserId: req.user._id, idempotencyKey: key });
      if (record && String(record.organizationId) === String(organization._id) &&
          record.storeName === req.body.storeName && record.proposedSlug === req.body.proposedSlug) {
        return sendSuccess(res, { request: record, replayed: true });
      }
      return next(new AppError('Idempotency key was already used for another request.', 409));
    }
    throw error;
  }
});

export const cancelOwnerRequest = asyncHandler(async (req, res, next) => {
  const request = await runInTransaction(async (session) => {
    const record = await StoreRequest.findOneAndUpdate({ _id: req.params.id, ownerUserId: req.user._id,
      status: 'pending' }, { $set: { status: 'cancelled' } }, { new: true, session });
    if (record) await logAudit({ tenantId: (await Organization.findById(record.organizationId).session(session))?.primaryStoreId,
      action: 'store_updated', user: req.user, req, session, description: `Store request cancelled: ${record._id}` });
    return record;
  }, { req });
  if (!request) return next(new AppError('Pending request not found.', 409));
  sendSuccess(res, { request });
});

export const listAdminRequests = asyncHandler(async (req, res) => {
  const filter = req.query.status ? { status: req.query.status } : {};
  const requests = await StoreRequest.find(filter).sort({ createdAt: -1 }).limit(100)
    .populate('organizationId', 'name maxStores status primaryStoreId')
    .populate('ownerUserId', 'name email phone').lean();
  sendSuccess(res, { requests });
});

export const getAdminRequestNotifications = asyncHandler(async (req, res) => {
  const notifications = await Notification.find({ userId: req.user._id, role: 'super_admin',
    type: 'store_request_submitted' }).sort({ createdAt: -1 }).limit(50).lean();
  sendSuccess(res, { notifications });
});

export const readAdminRequestNotification = asyncHandler(async (req, res, next) => {
  const notification = await Notification.findOneAndUpdate({ _id: req.params.id,
    userId: req.user._id, role: 'super_admin' },
  { $set: { isRead: true, readAt: new Date() } }, { new: true });
  if (!notification) return next(new AppError('Notification not found.', 404));
  sendSuccess(res, { notification });
});

export const approveRequest = asyncHandler(async (req, res, next) => {
  const request = await StoreRequest.findById(req.params.id);
  if (!request) return next(new AppError('Store request not found.', 404));
  try {
    const result = await provisionStore({ organizationId: request.organizationId,
      ownerUserId: request.ownerUserId, requestId: request._id, actor: req.user, req,
      plan: req.body.plan, enabledModules: req.body.enabledModules,
      publicStorefrontEnabled: req.body.publicStorefrontEnabled,
      onlineOrderingEnabled: req.body.onlineOrderingEnabled });
    sendSuccess(res, result, result.replayed ? 200 : 201);
  } catch (error) {
    if (error.code === 11000) return next(new AppError('Store slug is already in use.', 409));
    throw error;
  }
});

export const rejectRequest = asyncHandler(async (req, res, next) => {
  const result = await runInTransaction(async (session) => {
    const record = await StoreRequest.findOneAndUpdate({ _id: req.params.id, status: 'pending' },
      { $set: { status: 'rejected', rejectionReason: req.body.reason,
        reviewedAt: new Date(), reviewedBy: req.user._id } }, { new: true, session });
    if (!record) return null;
    const organization = await Organization.findById(record.organizationId).session(session);
    await logAudit({ tenantId: organization?.primaryStoreId, action: 'store_updated', user: req.user,
      req, session, description: `Store request rejected: ${record._id}; ${req.body.reason}` });
    await notify({ tenantId: organization.primaryStoreId, userId: record.ownerUserId,
      role: 'admin', type: 'store_request_rejected', title: 'Store request rejected',
      body: req.body.reason, data: { requestId: record._id }, session });
    return record;
  }, { req });
  if (!result) return next(new AppError('Pending request not found.', 409));
  sendSuccess(res, { request: result });
});
