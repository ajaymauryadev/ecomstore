import Store from '../models/Store.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { resolveStoreTimeZone } from '../utils/accountingDay.js';
import { businessRequestPolicy, evaluateStoredPolicy } from '../services/storePolicy.service.js';
import { supportWriteOperation } from '../services/supportGrant.service.js';
import { logAudit } from '../services/audit.service.js';

export const tenantIsolation = asyncHandler(async (req, res, next) => {
  const tenantId = req.tenantId;

  if (!tenantId) return next(new AppError('Tenant context required.', 403));

  const store = req.store ?? await Store.findById(tenantId);
  if (!store) return next(new AppError('Store not found.', 404));
  if (req.params.slug && store.slug !== req.params.slug) {
    return next(new AppError('Store not found.', 404));
  }
  if (req.supportGrant) {
    const path = req.originalUrl.split('?')[0];
    const safeRead = ['GET', 'HEAD'].includes(req.method) &&
      /^\/api\/v1\/(dashboard|products|categories|orders|inventory|stores\/mine)(?:\/|$)/.test(path) &&
      !/^\/api\/v1\/products\/import(?:\/|$)/.test(path);
    const operation = supportWriteOperation(req);
    const allowed = safeRead || (operation && req.supportGrant.operations.includes(operation));
    await logAudit({ tenantId: store._id, action: 'admin_login', user: req.user, req, required: true,
      description: `Support ${allowed ? 'authorized' : 'denied'} ${req.method} ${req.originalUrl.split('?')[0]} grant=${req.supportGrant._id} reason=${req.supportGrant.reason}` });
    if (!allowed) return next(new AppError('Support grant does not allow this operation.', 403));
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
