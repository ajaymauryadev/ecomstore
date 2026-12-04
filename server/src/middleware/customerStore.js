import Store from '../models/Store.js';
import { hasCustomerStore } from '../services/customerProfile.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { evaluateStoredPolicy } from '../services/storePolicy.service.js';

export const requireCustomerStore = asyncHandler(async (req, res, next) => {
  const store = await Store.findOne({ slug: req.params.slug });
  if (!store) return next(new AppError('Store not found or unavailable.', 404));
  const decision = await evaluateStoredPolicy(store, { activity: 'service' });
  if (!decision.allowed) return next(new AppError(decision.reason, decision.status));
  if (req.user?.role !== 'customer' || !await hasCustomerStore(req.user, store._id) ||
      String(req.tenantId) !== String(store._id)) {
    return next(new AppError('Store access denied.', 403));
  }
  req.store = store;
  req.tenantId = store._id;
  next();
});
