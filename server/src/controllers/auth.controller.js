import mongoose from 'mongoose';
import User from '../models/User.js';
import { claimStoreSlug, requireNewStoreSlug, publicStorePath } from '../services/storeSlug.service.js';
import { customerProfile, hasCustomerStore, scopedCustomer } from '../services/customerProfile.service.js';
import crypto from 'crypto';
import Store from '../models/Store.js';
import Organization from '../models/Organization.js';
import StoreMembership from '../models/StoreMembership.js';
import { hasCurrentStoreAccess, authorizedStore, scopeUserToStore } from '../services/storeMembership.service.js';
import { evaluateStoredPolicy } from '../services/storePolicy.service.js';
import RefreshToken from '../models/RefreshToken.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/response.js';
import {
  generateTokens,
  generateAccessToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  setRefreshCookie,
  clearRefreshCookie,
  getTokenExpiry,
} from '../utils/jwt.js';
import { logAudit } from '../services/audit.service.js';
import { disconnectSessionSockets, disconnectUserSockets } from '../config/socket.js';
import { runInTransaction } from '../utils/transaction.js';

const saveRefreshToken = async (userId, rawToken, req, session, sessionId) => {
  const hashed = hashToken(rawToken);
  const values = {
    userId,
    token: hashed,
    expiresAt: getTokenExpiry(rawToken),
    userAgent: req.headers['user-agent'],
    ip: req.ip,
    sessionId: sessionId ?? verifyRefreshToken(rawToken).sessionId,
  };
  if (session) return RefreshToken.create([values], { session });
  return RefreshToken.create(values);
};

const sanitizeUser = (user) => {
  const obj = user.toObject ? user.toObject() : { ...user };
  delete obj.password;
  delete obj.tokenVersion;
  delete obj.__v;
  return obj;
};
const authStore = (store) => store && ({
  _id: store._id, name: store.name, slug: store.slug, branding: store.branding,
  settings: store.settings, subscription: store.subscription,
});

export const register = asyncHandler(async (req, res, next) => {
  const { name, email, password, phone, storeName, storeSlug, rememberMe = false } = req.body;

  const existing = await User.findOne({ email });
  if (existing) return next(new AppError('Email is already registered.', 409));

  if (!storeName || !storeSlug) {
    return next(new AppError('Store name and slug are required.', 400));
  }
  requireNewStoreSlug(storeSlug);

  const slugTaken = await Store.findOne({ slug: storeSlug.toLowerCase() });
  if (slugTaken) return next(new AppError('Store URL is already taken.', 409));

  const result = await runInTransaction(async (session) => {
    const [store] = await Store.create([{
      name: storeName,
      slug: storeSlug.toLowerCase(),
    }], { session });
    await claimStoreSlug(store.slug, store._id, session);

    const [user] = await User.create([{
      name, email, password, phone, role: 'store_owner', tenantId: store._id,
    }], { session });
    store.ownerId = user._id;
    const [organization] = await Organization.create([{
      name: store.name, ownerUserId: user._id, primaryStoreId: store._id,
    }], { session });
    store.organizationId = organization._id;
    await store.save({ session });
    await StoreMembership.create([{
      userId: user._id, storeId: store._id, organizationId: organization._id, role: 'store_owner',
    }], { session });

    const tokens = generateTokens(user, { rememberMe });
    await saveRefreshToken(user._id, tokens.refreshToken, req, session);
    return { store, user, ...tokens };
  });

  setRefreshCookie(res, result.refreshToken, { rememberMe });
  sendSuccess(res, {
    user: sanitizeUser(result.user),
    accessToken: result.accessToken,
    store: result.store,
  }, 201);
});

export const login = asyncHandler(async (req, res, next) => {
  const { email, password, rememberMe = false } = req.body;

  const user = await User.findOne({ email }).select('+password +tokenVersion');
  if (!user || !(await user.comparePassword(password))) {
    return next(new AppError('Invalid email or password.', 401));
  }

  if (!user.isActive) return next(new AppError('Account is deactivated. Contact support.', 401));

  user.lastLogin = new Date();
  await user.save({ validateModifiedOnly: true });

  let store = null;
  if (user.tenantId) {
    store = await Store.findById(user.tenantId);
    const decision = await evaluateStoredPolicy(store, { activity: 'read' });
    if (!decision.allowed || (user.role !== 'customer' && !await hasCurrentStoreAccess(user, store))) {
      if (user.role !== 'store_owner') return next(new AppError(decision.allowed
        ? 'Store membership is unavailable.' : decision.reason, decision.allowed ? 403 : decision.status));
      store = null;
    }
  }

  const { accessToken, refreshToken } = generateTokens(user, { rememberMe, storeId: store?._id ?? null });
  await saveRefreshToken(user._id, refreshToken, req);
  setRefreshCookie(res, refreshToken, { rememberMe });

  if (user.role !== 'customer') {
    await logAudit({ tenantId: user.tenantId, action: 'admin_login', user: { _id: user._id, name: user.name, role: user.role }, description: `${user.role} login`, req });
  }

  if (store) await scopeUserToStore(user, store);
  sendSuccess(res, { user: sanitizeUser(user), accessToken, store: authStore(store) });
});

export const refreshToken = asyncHandler(async (req, res, next) => {
  const raw = req.cookies?.refreshToken;
  if (!raw) return next(new AppError('Refresh token not found.', 401));

  let decoded;
  try {
    decoded = verifyRefreshToken(raw);
  } catch {
    clearRefreshCookie(res);
    return next(new AppError('Invalid or expired refresh token.', 401));
  }

  // Leave the cookie intact while the driver reconnects. A buffered session
  // would otherwise tie up the login screen for the full connection timeout.
  const unavailable = () => res.set('Retry-After', '2').status(503).json({
    success: false, message: 'Session service temporarily unavailable.', retryAt: Date.now() + 2000,
  });
  if (mongoose.connection.readyState !== 1) return unavailable();
  const hashed = hashToken(raw);
  const result = await runInTransaction(async (session) => {
    const now = new Date();
    const stored = await RefreshToken.findOne({ token: hashed, userId: decoded.userId }).session(session);
    if (!stored) {
      return { failure: 'Refresh token is no longer valid.', statusCode: 401 };
    }
    if (stored.isRevoked || stored.expiresAt <= now) {
      const parallelRotation = stored.rotatedAt && now.getTime() - stored.rotatedAt.getTime() <= 10_000;
      if (!parallelRotation) {
        // Reuse invalidates this login only; other devices keep their sessions.
        const scope = stored.sessionId ? { sessionId: stored.sessionId } : { token: hashed };
        await RefreshToken.updateMany({ userId: decoded.userId, ...scope }, { isRevoked: true }, { session });
      }
      return {
        failure: parallelRotation
          ? 'This session was just refreshed by another request.'
          : 'Refresh token reuse was detected. Please log in again.',
        statusCode: parallelRotation ? 409 : 401,
        preserveCookie: parallelRotation,
        revokedSessionId: parallelRotation ? null : stored.sessionId,
      };
    }

    const user = await User.findById(decoded.userId).select('+tokenVersion').session(session);
    if (!user || !user.isActive || user.changedPasswordAfter(decoded.iat)) {
      await RefreshToken.updateMany({ userId: decoded.userId }, { isRevoked: true }, { session });
      return { failure: 'Session is no longer valid. Please log in again.', statusCode: 401, revokedUserId: decoded.userId };
    }

    // The refresh cookie is shared by browser tabs. The signed access claim
    // carries each tab's selection, including when the access token expired.
    const requestedStoreId = req.get('x-selected-store-id');
    if (requestedStoreId && !/^[a-f\d]{24}$/i.test(requestedStoreId)) {
      return { failure: 'Store membership is unavailable.', statusCode: 403, preserveCookie: true };
    }
    let selectedId = requestedStoreId || user.tenantId;
    if (user.role === 'customer' && requestedStoreId && !await hasCustomerStore(user, requestedStoreId)) {
      return { failure: 'Store membership is unavailable.', statusCode: 403, preserveCookie: true };
    }
    const access = /^Bearer ([^\s]+)$/i.exec(req.get('authorization') ?? '');
    if (access && access[1].length <= 4096) {
      try {
        const claims = verifyAccessToken(access[1], { ignoreExpiration: true });
        if (claims.userId === String(user._id) && claims.sessionId === stored.sessionId &&
            claims.role === user.role && Number(claims.tokenVersion || 0) === Number(user.tokenVersion || 0)) {
          selectedId = claims.tenantId;
        }
      } catch { /* The cookie still identifies the session's original store. */ }
    }
    let store = null;
    if (selectedId) {
      store = user.role === 'customer' && await hasCustomerStore(user, selectedId)
        ? await Store.findById(selectedId).session(session)
        : await authorizedStore(user, selectedId, session);
      const decision = store && await evaluateStoredPolicy(store, { activity: 'read' });
      if (!store || !decision.allowed) {
        if (user.role !== 'store_owner') return { failure: store ? decision.reason : 'Store membership is unavailable.',
          statusCode: store ? decision.status : 403, preserveCookie: true };
        store = null;
      } else await scopeUserToStore(user, store, session);
    }

    const rememberMe = Boolean(decoded.rememberMe);
    stored.sessionId ||= stored._id.toString();
    const tokens = generateTokens(user, { rememberMe, sessionId: stored.sessionId, storeId: store?._id ?? null });
    stored.isRevoked = true;
    stored.rotatedAt = now;
    stored.replacedByTokenHash = hashToken(tokens.refreshToken);
    await stored.save({ session });
    await saveRefreshToken(user._id, tokens.refreshToken, req, session, stored.sessionId);
    const profile = user.role === 'customer' && store
      ? await customerProfile(user, store._id, { create: true, session }) : null;
    return { user, store, profile, rememberMe, ...tokens };
  }).catch(error => {
    if (error instanceof mongoose.mongo.MongoNetworkError ||
        error instanceof mongoose.mongo.MongoServerSelectionError ||
        error.name === 'MongooseError' && /^Connection operation buffering timed out/.test(error.message))
      return null;
    throw error;
  });
  if (!result) return unavailable();

  if (result.failure) {
    if (result.revokedSessionId) disconnectSessionSockets(decoded.userId, result.revokedSessionId);
    if (result.revokedUserId) disconnectUserSockets(result.revokedUserId);
    if (!result.preserveCookie) clearRefreshCookie(res);
    return next(new AppError(result.failure, result.statusCode));
  }

  setRefreshCookie(res, result.refreshToken, { rememberMe: result.rememberMe });
  sendSuccess(res, { user: result.user.role === 'customer' && result.store
    ? scopedCustomer(result.user, result.store._id, result.profile) : sanitizeUser(result.user),
  accessToken: result.accessToken, store: authStore(result.store) });
});

export const logout = asyncHandler(async (req, res) => {
  const raw = req.cookies?.refreshToken;

  if (raw) {
    const hashed = hashToken(raw);
    const revoked = await RefreshToken.findOneAndUpdate({ token: hashed }, { isRevoked: true });
    if (revoked) disconnectSessionSockets(revoked.userId, revoked.sessionId);
  }

  clearRefreshCookie(res);
  sendSuccess(res, null, 200);
});

export const getMe = asyncHandler(async (req, res) => {
  const user = await User.findById(req.user._id);
  let store = null;
  if (req.tenantId) {
    store = await Store.findById(req.tenantId).select('name slug branding settings subscription');
  }
  if (store) await scopeUserToStore(user, store);
  const profile = user.role === 'customer' && store
    ? await customerProfile(user, store._id, { create: true }) : null;
  sendSuccess(res, { user: profile ? scopedCustomer(user, store._id, profile) : user, store });
});

export const selectStore = asyncHandler(async (req, res, next) => {
  const store = req.user.role === 'customer' && await hasCustomerStore(req.user, req.body.storeId)
    ? await Store.findById(req.body.storeId) : await authorizedStore(req.user, req.body.storeId);
  if (!store) return next(new AppError('Store membership is unavailable.', 403));
  const decision = await evaluateStoredPolicy(store, { activity: 'read' });
  if (!decision.allowed) return next(new AppError(decision.reason, decision.status));
  const user = await User.findById(req.user._id).select('+tokenVersion');
  await scopeUserToStore(user, store);
  const claims = verifyAccessToken(req.get('authorization').replace(/^Bearer /i, ''));
  const active = await RefreshToken.exists({ userId: user._id, sessionId: claims.sessionId,
    isRevoked: false, expiresAt: { $gt: new Date() } });
  if (!active) return next(new AppError('Session is no longer valid.', 401));
  const accessToken = generateAccessToken({
    userId: String(user._id), role: user.role, tenantId: String(store._id),
    tokenVersion: Number(user.tokenVersion || 0), tokenId: crypto.randomUUID(),
    sessionId: claims.sessionId,
  });
  const profile = user.role === 'customer' ? await customerProfile(user, store._id, { create: true }) : null;
  sendSuccess(res, { user: profile ? scopedCustomer(user, store._id, profile) : sanitizeUser(user),
    store: authStore(store), accessToken });
});

export const getOwnerStores = asyncHandler(async (req, res, next) => {
  if (req.user.role !== 'store_owner') return next(new AppError('Store owner access required.', 403));
  const memberships = await StoreMembership.find({ userId: req.user._id, role: 'store_owner', isActive: true })
    .select('storeId organizationId').lean();
  const organizations = await Organization.find({ _id: { $in: memberships.map((entry) => entry.organizationId) },
    ownerUserId: req.user._id }).select('name status maxStores mayRequestStores').lean();
  const owned = new Map(organizations.map((organization) => [String(organization._id), organization]));
  const stores = await Store.find({ _id: { $in: [...memberships.map((entry) => entry.storeId), req.user.tenantId] } })
    .select('name slug branding organizationId ownerId isActive administrativeStatus subscription').lean();
  const authorized = stores.filter((store) => store.organizationId
    ? owned.has(String(store.organizationId)) && memberships.some((entry) =>
      String(entry.storeId) === String(store._id) && String(entry.organizationId) === String(store.organizationId))
    : String(store._id) === String(req.user.tenantId) && String(store.ownerId) === String(req.user._id));
  const now = Date.now();
  const items = authorized.map((store) => {
    const organization = owned.get(String(store.organizationId));
    const subscriptionValid = store.subscription?.isActive === true &&
      ((store.subscription.lifetimeFree === true && store.subscription.plan === 'lifetime_free' &&
        store.subscription.expiresAt == null) ||
        (store.subscription.expiresAt && new Date(store.subscription.expiresAt).getTime() > now));
    const status = (store.administrativeStatus ?? 'active') === 'archived' ? 'archived'
      : (organization?.status ?? 'active') !== 'active' || !store.isActive ||
      (store.administrativeStatus ?? 'active') !== 'active' ? 'suspended'
      : subscriptionValid ? 'active' : 'expired';
    return { _id: store._id, name: store.name, slug: store.slug, branding: store.branding,
      publicUrl: publicStorePath(store.slug), status, subscription: {
        plan: store.subscription?.plan, expiresAt: store.subscription?.expiresAt,
        lifetimeFree: store.subscription?.lifetimeFree === true, valid: Boolean(subscriptionValid),
      }, organization: { name: organization?.name ?? store.name, status: organization?.status ?? 'active' } };
  });
  const quotas = await Promise.all(organizations.map(async (organization) => ({ organizationId: organization._id,
    name: organization.name, maxStores: organization.maxStores, mayRequestStores: organization.mayRequestStores,
    used: await Store.countDocuments({ organizationId: organization._id }) })));
  for (const store of authorized.filter((entry) => !entry.organizationId)) {
    quotas.push({ organizationId: null, name: store.name, maxStores: 1, used: 1 });
  }
  sendSuccess(res, { stores: items, quota: quotas });
});

export const updatePassword = asyncHandler(async (req, res, next) => {
  const { currentPassword, newPassword } = req.body;

  const user = await User.findById(req.user._id).select('+password +tokenVersion');
  if (!(await user.comparePassword(currentPassword))) {
    return next(new AppError('Current password is incorrect.', 400));
  }

  const { accessToken, refreshToken } = await runInTransaction(async (session) => {
    user.password = newPassword;
    await user.save({ session });
    const tokens = generateTokens(user, { storeId: req.tenantId });
    await RefreshToken.updateMany({ userId: user._id }, { isRevoked: true }, { session });
    await saveRefreshToken(user._id, tokens.refreshToken, req, session);
    return tokens;
  });
  setRefreshCookie(res, refreshToken);
  disconnectUserSockets(user._id);

  if (req.store) await scopeUserToStore(user, req.store);
  const profile = user.role === 'customer' && req.store
    ? await customerProfile(user, req.store._id, { create: true }) : null;
  sendSuccess(res, { user: profile ? scopedCustomer(user, req.store._id, profile) : sanitizeUser(user),
    store: authStore(req.store), accessToken });
});
