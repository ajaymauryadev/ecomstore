import Store from '../models/Store.js';
import { hasCustomerStore } from '../services/customerProfile.service.js';
import Order from '../models/Order.js';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { hashGuestOrderToken } from '../utils/orderAccessToken.js';
import { evaluateStoredPolicy } from '../services/storePolicy.service.js';

const notFound = () => new AppError('Order not found.', 404);

export const requireCustomerOrderAccess = asyncHandler(async (req, res, next) => {
  const store = await Store.findOne({ slug: req.params.slug });
  if (!store) return next(new AppError('Store not found.', 404));
  const decision = await evaluateStoredPolicy(store, { activity: 'service' });
  if (!decision.allowed) return next(new AppError(decision.reason, decision.status));
  if (!mongoose.isValidObjectId(req.params.orderId)) return next(notFound());

  const order = await Order.findOne({ _id: req.params.orderId, tenantId: store._id })
    .select('+guestAccessTokenHash');
  if (!order) return next(notFound());

  if (req.user) {
    const sameTenant = String(req.tenantId) === String(store._id) && await hasCustomerStore(req.user, store._id);
    const ownsOrder = order.customerId?.toString() === req.user._id.toString();
    if (req.user.role !== 'customer' || !sameTenant || !ownsOrder) return next(notFound());
  } else {
    const token = req.get('x-order-access-token');
    if (!token || token.length < 32 || token.length > 256 || !order.guestAccessTokenHash) return next(notFound());
    const suppliedHash = Buffer.from(hashGuestOrderToken(token), 'hex');
    const storedHash = Buffer.from(order.guestAccessTokenHash, 'hex');
    if (suppliedHash.length !== storedHash.length || !crypto.timingSafeEqual(suppliedHash, storedHash)) {
      return next(notFound());
    }
  }

  req.store = store;
  req.order = order;
  req.tenantId = store._id;
  next();
});
