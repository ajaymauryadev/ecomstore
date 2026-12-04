import { verifyAccessToken } from '../utils/jwt.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import User from '../models/User.js';
import { hasCustomerStore } from '../services/customerProfile.service.js';
import Store from '../models/Store.js';
import RefreshToken from '../models/RefreshToken.js';
import { hasCurrentStoreAccess, scopeUserToStore } from '../services/storeMembership.service.js';
import { evaluateStoredPolicy } from '../services/storePolicy.service.js';
import { validSupportGrant } from '../services/supportGrant.service.js';

const accessVerification = Symbol('accessVerification');

export function accessClaims(req) {
  if (!req[accessVerification]) {
    const match = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') ?? '');
    try {
      const claims = match && match[1].length <= 4096 ? verifyAccessToken(match[1]) : null;
      req[accessVerification] = { claims };
    } catch (error) {
      req[accessVerification] = { error };
    }
  }
  if (req[accessVerification].error) throw req[accessVerification].error;
  return req[accessVerification].claims;
}

export const protect = asyncHandler(async (req, res, next) => {
  const decoded = accessClaims(req);
  if (!decoded) return next(new AppError('Not authenticated. Please log in.', 401));

  const user = await User.findById(decoded.userId).select('+tokenVersion');
  if (!user) return next(new AppError('User no longer exists.', 401));
  if (!user.isActive) return next(new AppError('Account is deactivated.', 401));
  if (Number(decoded.tokenVersion || 0) !== Number(user.tokenVersion || 0)) {
    return next(new AppError('Session is no longer valid. Please log in again.', 401));
  }
  if (user.changedPasswordAfter(decoded.iat)) {
    return next(new AppError('Password changed since this token was issued. Please log in again.', 401));
  }

  if (decoded.role !== user.role) {
    return next(new AppError('Authentication context is no longer valid. Please log in again.', 401));
  }
  if (!decoded.sessionId || !await RefreshToken.exists({ userId: user._id,
    sessionId: decoded.sessionId, isRevoked: false, expiresAt: { $gt: new Date() } })) {
    return next(new AppError('Session is no longer valid. Please log in again.', 401));
  }
  const supportGrantId = req.get('x-support-grant-id');
  if (supportGrantId) {
    if (user.role !== 'super_admin' || decoded.tenantId) {
      return next(new AppError('Support grant requires a platform administrator session.', 403));
    }
    const context = await validSupportGrant(user._id, supportGrantId);
    if (!context) return next(new AppError('Support grant is expired, revoked, or unavailable.', 403));
    req.supportGrant = context.grant;
    req.store = context.store;
    res.set('Cache-Control', 'private, no-store');
  }
  if (decoded.tenantId && !req.allowStoreMetadataOnly) {
    const store = await Store.findById(decoded.tenantId);
    if (user.role === 'customer'
      ? !store || !await hasCustomerStore(user, store._id)
      : !await hasCurrentStoreAccess(user, store)) {
      return next(new AppError('Store membership is unavailable.', 403));
    }
    const decision = await evaluateStoredPolicy(store, { activity: 'read' });
    if (!decision.allowed) return next(new AppError(decision.reason, decision.status));
    req.store = store;
    await scopeUserToStore(user, store);
  }

  req.user = user;
  req.tenantId = req.store?._id ?? null;
  next();
});

export const optionalAuth = asyncHandler(async (req, res, next) => {
  try {
    const decoded = accessClaims(req);
    if (!decoded) return next();
    const user = await User.findById(decoded.userId).select('+tokenVersion');
    const activeSession = decoded.sessionId && await RefreshToken.exists({ userId: decoded.userId,
      sessionId: decoded.sessionId, isRevoked: false, expiresAt: { $gt: new Date() } });
    const store = decoded.tenantId ? await Store.findById(decoded.tenantId) : null;
    if (activeSession && user?.isActive &&
        Number(decoded.tokenVersion || 0) === Number(user.tokenVersion || 0) &&
        !user.changedPasswordAfter(decoded.iat) &&
        decoded.role === user.role &&
        (!decoded.tenantId || (((user.role === 'customer' && store && await hasCustomerStore(user, store._id)) ||
          await hasCurrentStoreAccess(user, store)) &&
          (await evaluateStoredPolicy(store, { activity: 'read' })).allowed))) {
      req.user = user;
      req.tenantId = store?._id ?? null;
      if (store) req.store = store;
      if (store) await scopeUserToStore(user, store);
    }
  } catch {
    // ignore — optional auth
  }
  next();
});
