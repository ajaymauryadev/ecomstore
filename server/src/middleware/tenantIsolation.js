import Store from '../models/Store.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { resolveStoreTimeZone } from '../utils/accountingDay.js';
import { businessRequestPolicy, evaluateStoredPolicy } from '../services/storePolicy.service.js';

export const tenantIsolation = asyncHandler(async (req, res, next) => {
  if (req.user?.role === 'super_admin') return next();

  const tenantId = req.tenantId || req.user?.tenantId;

  if (!tenantId) return next(new AppError('Tenant context required.', 403));

  const store = req.store ?? await Store.findById(tenantId);
  if (!store) return next(new AppError('Store not found.', 404));
  if (req.params.slug && store.slug !== req.params.slug) {
    return next(new AppError('Store not found.', 404));
  }
  const decision = await evaluateStoredPolicy(store, businessRequestPolicy(req));
  if (!decision.allowed) return next(new AppError(decision.reason, decision.status));

  req.store = store;
  req.tenantId = store._id;
  req.storeTimeZone = resolveStoreTimeZone(store.settings?.timezone);
  next();
});

export const scopeToTenant = (Model) => ({
  find: (tenantId, query = {}) => Model.find({ ...query, tenantId }),
  findOne: (tenantId, query = {}) => Model.findOne({ ...query, tenantId }),
});
