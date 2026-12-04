import Store from '../models/Store.js';
import Organization from '../models/Organization.js';
import SupportGrant from '../models/SupportGrant.js';
import { SUPPORT_WRITE_OPERATIONS, validSupportGrant } from '../services/supportGrant.service.js';
import StoreMembership from '../models/StoreMembership.js';
import { evaluateStoredPolicy } from '../services/storePolicy.service.js';
import User from '../models/User.js';
import { claimStoreSlug, requireNewStoreSlug } from '../services/storeSlug.service.js';
import Plan from '../models/Plan.js';
import Order from '../models/Order.js';
import Product from '../models/Product.js';
import AuditLog from '../models/AuditLog.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess, sendPaginated } from '../utils/response.js';
import { logAudit } from '../services/audit.service.js';
import { runInTransaction } from '../utils/transaction.js';
import { escapeRegex, parsePagination } from '../utils/query.js';
import { disconnectTenantSockets } from '../config/socket.js';
import { provisionStore } from '../services/storeProvisioning.service.js';
import StoreDeletion from '../models/StoreDeletion.js';

export const getSystemStats = asyncHandler(async (req, res) => {
  const [
    totalStores, activeStores, totalUsers, expiringStores, recentStores,
    planDistribution,
  ] = await Promise.all([
    Store.countDocuments(),
    Store.countDocuments({ isActive: true }),
    User.countDocuments(),
    Store.countDocuments({
      'subscription.expiresAt': { $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), $gte: new Date() },
    }),
    Store.find().sort({ createdAt: -1 }).limit(10).populate('ownerId', 'name email phone').lean(),
    Store.aggregate([
      { $group: { _id: '$subscription.plan', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
  ]);

  sendSuccess(res, {
    totalStores, activeStores, inactiveStores: totalStores - activeStores,
    totalUsers, expiringThisWeek: expiringStores,
    recentStores, planDistribution,
  });
});

export const getStores = asyncHandler(async (req, res) => {
  const { search, plan, isActive } = req.query;
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const filter = {};
  if (search) {
    const pattern = new RegExp(escapeRegex(String(search).trim().slice(0, 80)), 'i');
    filter.$or = [{ name: pattern }, { slug: pattern }];
  }
  if (plan) filter['subscription.plan'] = plan;
  if (isActive !== undefined) filter.isActive = isActive === 'true';

  const [stores, total] = await Promise.all([
    Store.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .populate('ownerId', 'name email phone').lean(),
    Store.countDocuments(filter),
  ]);

  sendPaginated(res, stores, total, page, limit);
});

export const getOrganizations = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const search = String(req.query.search || '').trim().slice(0, 80);
  const ownerIds = search ? await User.find({ $or: [
    { name: new RegExp(escapeRegex(search), 'i') },
    { email: new RegExp(escapeRegex(search), 'i') },
  ] }).select('_id').limit(200).lean() : [];
  const filter = search ? { $or: [
    { name: new RegExp(escapeRegex(search), 'i') },
    { ownerUserId: { $in: ownerIds.map((owner) => owner._id) } },
  ] } : {};
  const [organizations, total] = await Promise.all([
    Organization.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .populate('ownerUserId', 'name email phone').lean(),
    Organization.countDocuments(filter),
  ]);
  sendPaginated(res, organizations, total, page, limit);
});

export const getOrganizationDetail = asyncHandler(async (req, res, next) => {
  const organization = await Organization.findById(req.params.id)
    .populate('ownerUserId', 'name email phone').lean();
  if (!organization) return next(new AppError('Organization not found.', 404));
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const filter = { organizationId: organization._id };
  const [stores, total] = await Promise.all([
    Store.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .select('name slug isActive administrativeStatus publicStorefrontEnabled onlineOrderingEnabled subscription').lean(),
    Store.countDocuments(filter),
  ]);
  sendSuccess(res, { organization, stores, meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
});

export const updateOrganizationQuota = asyncHandler(async (req, res, next) => {
  const organization = await Organization.findById(req.params.id);
  if (!organization) return next(new AppError('Organization not found.', 404));
  if (Object.hasOwn(req.body, 'maxStores')) organization.maxStores = req.body.maxStores;
  if (Object.hasOwn(req.body, 'mayRequestStores')) organization.mayRequestStores = req.body.mayRequestStores;
  await organization.save();
  await logAudit({ action: 'store_updated', user: req.user, req,
    description: `Organization ${organization._id} quota=${organization.maxStores ?? 'unlimited'} requests=${organization.mayRequestStores}` });
  sendSuccess(res, { organization });
});

export const createSupportGrant = asyncHandler(async (req, res, next) => {
  const store = await Store.findById(req.params.id);
  if (!store) return next(new AppError('Store not found.', 404));
  const policy = await evaluateStoredPolicy(store, { activity: 'read' });
  if (!policy.allowed) return next(new AppError(policy.reason, policy.status));
  const operations = req.body.operations || [];
  if (!Array.isArray(operations) || operations.length > 4 ||
      !operations.every((operation) => Object.hasOwn(SUPPORT_WRITE_OPERATIONS, operation)) ||
      new Set(operations).size !== operations.length) {
    return next(new AppError('Invalid support write operations.', 400));
  }
  if (operations.length) {
    const admin = await User.findById(req.user._id).select('+password');
    if (!req.body.password || !await admin.comparePassword(req.body.password)) {
      return next(new AppError('Recent reauthentication is required for support writes.', 403));
    }
  }
  const grant = await runInTransaction(async (session) => {
    const [issued] = await SupportGrant.create([{ adminId: req.user._id, storeId: store._id,
      organizationId: store.organizationId, reason: req.body.reason, operations,
      expiresAt: new Date(Date.now() + (operations.length ? 5 : 15) * 60 * 1000) }], { session });
    await logAudit({ tenantId: store._id, action: 'admin_login', user: req.user, req, session,
      description: `Support grant ${issued._id} issued; operations=${operations.join(',') || 'read'}; reason=${issued.reason}; expires=${issued.expiresAt.toISOString()}` });
    return issued;
  });
  sendSuccess(res, { grant }, 201);
});

export const revokeSupportGrant = asyncHandler(async (req, res, next) => {
  const grant = await runInTransaction(async (session) => {
    const revoked = await SupportGrant.findOneAndUpdate({ _id: req.params.grantId, storeId: req.params.id,
      adminId: req.user._id, revokedAt: null }, { $set: { revokedAt: new Date() } }, { new: true, session });
    if (revoked) await logAudit({ tenantId: revoked.storeId, action: 'admin_login', user: req.user, req, session,
      description: `Support grant ${revoked._id} revoked; reason=${revoked.reason}` });
    return revoked;
  });
  if (!grant) return next(new AppError('Support grant not found.', 404));
  sendSuccess(res, { grant });
});

export const getSupportGrant = asyncHandler(async (req, res, next) => {
  const context = await validSupportGrant(req.user._id, req.params.grantId);
  if (!context || String(context.store._id) !== req.params.id) {
    return next(new AppError('Support grant is expired, revoked, or unavailable.', 403));
  }
  sendSuccess(res, { grant: context.grant, store: { _id: context.store._id, name: context.store.name } });
});

export const getSupportData = asyncHandler(async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  const context = await validSupportGrant(req.user._id, req.params.grantId);
  if (!context || String(context.store._id) !== req.params.id) {
    return next(new AppError('Support grant is expired, revoked, or unavailable.', 403));
  }
  const kind = req.query.kind === 'orders' ? 'orders' : 'products';
  const Model = kind === 'orders' ? Order : Product;
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 10, maxLimit: 50 });
  const filter = { tenantId: context.store._id };
  const [records, total] = await Promise.all([
    Model.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .select(kind === 'orders' ? 'orderNumber status total createdAt' : 'name sku price isActive createdAt').lean(),
    Model.countDocuments(filter),
  ]);
  await logAudit({ tenantId: context.store._id, action: 'admin_login', user: req.user, req, required: true,
    description: `Support read ${kind} grant=${context.grant._id} reason=${context.grant.reason}` });
  sendPaginated(res, records, total, page, limit);
});

export const getStoreDetail = asyncHandler(async (req, res, next) => {
  const store = await Store.findById(req.params.id).populate('ownerId', 'name email phone role').lean();
  if (!store) return next(new AppError('Store not found.', 404));

  const [productCount, orderCount, userCount, recentAudit] = await Promise.all([
    Product.countDocuments({ tenantId: store._id }),
    Order.countDocuments({ tenantId: store._id }),
    User.countDocuments({ tenantId: store._id }),
    AuditLog.find({ tenantId: store._id }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);

  sendSuccess(res, { store, stats: { productCount, orderCount, userCount }, recentAudit });
});

export const createStore = asyncHandler(async (req, res, next) => {
  const { ownerName, ownerPhone, ownerEmail, ownerPassword, storeName, storeSlug, plan = 'trial', organizationId } = req.body;

  if (organizationId) {
    const organization = await Organization.findById(organizationId);
    if (!organization) return next(new AppError('Organization not found.', 404));
    try {
      const result = await provisionStore({ organizationId, ownerUserId: organization.ownerUserId,
        storeName, storeSlug, address: req.body.address, contact: req.body.contact, plan,
        enabledModules: req.body.enabledModules, publicStorefrontEnabled: req.body.publicStorefrontEnabled,
        onlineOrderingEnabled: req.body.onlineOrderingEnabled, actor: req.user, req });
      return sendSuccess(res, { store: result.store, owner: await User.findById(organization.ownerUserId) }, 201);
    } catch (error) {
      if (error.code === 11000) return next(new AppError('Store slug is already in use.', 409));
      throw error;
    }
  }

  if (!ownerPhone || !ownerEmail || !ownerPassword || !storeName || !storeSlug) {
    return next(new AppError('Owner phone, email, password, store name, and slug are required.', 400));
  }
  requireNewStoreSlug(storeSlug);
  const result = await runInTransaction(async (session) => {
    if (await User.exists({ email: ownerEmail }).session(session)) {
      throw new AppError('Owner email is already registered.', 409);
    }
    if (await Store.exists({ slug: storeSlug }).session(session)) {
      throw new AppError('Store slug is already in use.', 409);
    }
    const planDoc = await Plan.findOne({ name: plan, isActive: true }).session(session);
    const durationDays = planDoc?.durationDays || 30;
    const expiresAt = new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000);
    const [store] = await Store.create([{
      name: String(storeName).trim(),
      slug: String(storeSlug).trim().toLowerCase(),
      address: req.body.address,
      contact: req.body.contact,
      publicStorefrontEnabled: req.body.publicStorefrontEnabled ?? true,
      onlineOrderingEnabled: req.body.onlineOrderingEnabled ?? true,
      subscription: {
        plan,
        planId: planDoc?._id,
        expiresAt,
        isActive: true,
      },
      moduleSettings: {
        enabledModules: req.body.enabledModules ?? planDoc?.modules ?? ['pos', 'inventory', 'storefront'],
      },
      ...(planDoc?.limits ? { limits: planDoc.limits } : {}),
    }], { session });
    await claimStoreSlug(store.slug, store._id, session);
    const [owner] = await User.create([{
      name: String(ownerName || `${storeName} Owner`).trim(),
      phone: ownerPhone,
      email: String(ownerEmail).trim().toLowerCase(),
      password: ownerPassword,
      role: 'store_owner',
      tenantId: store._id,
    }], { session });
    store.ownerId = owner._id;
    const [organization] = await Organization.create([{
      name: store.name, ownerUserId: owner._id, primaryStoreId: store._id,
    }], { session });
    store.organizationId = organization._id;
    await store.save({ session });
    await StoreMembership.create([{
      userId: owner._id, storeId: store._id, organizationId: organization._id, role: 'store_owner',
    }], { session });
    return { store, owner };
  });
  const { store, owner } = result;

  await logAudit({ tenantId: store._id, action: 'store_updated', user: req.user, description: `Store created by super admin: ${storeName}`, req });

  sendSuccess(res, { store, owner }, 201);
});

export const updateStoreSubscription = asyncHandler(async (req, res, next) => {
  const { plan, expiresAt, isActive, paymentRef, price } = req.body;
  const store = await Store.findById(req.params.id);
  if (!store) return next(new AppError('Store not found.', 404));

  if (plan) {
    const planDoc = await Plan.findOne({ name: plan });
    store.subscription.plan = plan;
    if (plan === 'lifetime_free') {
      store.subscription.lifetimeFree = true;
      store.subscription.expiresAt = null;
    } else if (store.subscription.lifetimeFree) {
      store.subscription.lifetimeFree = false;
      if (!expiresAt) return next(new AppError('Expiration is required when ending lifetime-free access.', 400));
    }
    if (planDoc) {
      store.subscription.planId = planDoc._id;
      store.moduleSettings.enabledModules = planDoc.modules;
      store.limits = { ...store.limits, ...planDoc.limits };
    } else {
      store.subscription.planId = null;
    }
  }
  if (expiresAt && store.subscription.lifetimeFree) {
    return next(new AppError('Lifetime-free access cannot have an expiration date.', 400));
  }
  if (expiresAt) {
    store.subscription.expiresAt = new Date(expiresAt);
    store.subscription.renewedAt = new Date();
  }
  if (isActive !== undefined) store.subscription.isActive = isActive;
  if (paymentRef) store.subscription.paymentRef = paymentRef;
  if (price !== undefined) store.subscription.price = price;
  await store.save();
  if (!(await evaluateStoredPolicy(store, { activity: 'write' })).allowed) disconnectTenantSockets(store._id);

  await logAudit({ tenantId: store._id, action: 'plan_changed', user: req.user, description: `Subscription updated: plan=${plan || store.subscription.plan}, expires=${expiresAt || store.subscription.expiresAt}`, req });

  sendSuccess(res, { store });
});

export const toggleStoreStatus = asyncHandler(async (req, res, next) => {
  const store = await Store.findById(req.params.id);
  if (!store) return next(new AppError('Store not found.', 404));
  if (store.administrativeStatus === 'archived') return next(new AppError('Archived store requires an explicit restore.', 409));
  store.isActive = !store.isActive;
  store.administrativeStatus = store.isActive ? 'active' : 'suspended';
  await store.save();
  if (!store.isActive) disconnectTenantSockets(store._id);
  await logAudit({ tenantId: store._id, action: 'store_updated', user: req.user, description: `Store ${store.isActive ? 'activated' : 'deactivated'}`, req });
  sendSuccess(res, { store });
});

export const updateStorePolicy = asyncHandler(async (req, res, next) => {
  const store = await Store.findById(req.params.id);
  if (!store) return next(new AppError('Store not found.', 404));
    if (await StoreDeletion.exists({ _id: store._id, state: { $ne: 'complete' } })) {
      return next(new AppError('Store deletion is in progress; restore is unavailable.', 409));
    }
  if (req.body.administrativeStatus !== undefined) {
    store.administrativeStatus = req.body.administrativeStatus;
    store.isActive = req.body.administrativeStatus === 'active';
  }
  if (req.body.publicStorefrontEnabled !== undefined) store.publicStorefrontEnabled = req.body.publicStorefrontEnabled;
  if (req.body.onlineOrderingEnabled !== undefined) store.onlineOrderingEnabled = req.body.onlineOrderingEnabled;
  await store.save();
  if (!(await evaluateStoredPolicy(store, { activity: 'socket' })).allowed) disconnectTenantSockets(store._id);
  await logAudit({ tenantId: store._id, action: 'store_updated', user: req.user,
    description: `Store policy updated: status=${store.administrativeStatus}, storefront=${store.publicStorefrontEnabled}, ordering=${store.onlineOrderingEnabled}`, req });
  sendSuccess(res, { store });
});

export const updateOrganizationStatus = asyncHandler(async (req, res, next) => {
  const organization = await Organization.findById(req.params.id);
  if (!organization) return next(new AppError('Organization not found.', 404));
  organization.status = req.body.status;
  await organization.save();
  if (organization.status !== 'active') {
    const stores = await Store.find({ organizationId: organization._id }).select('_id').lean();
    for (const store of stores) disconnectTenantSockets(store._id);
  }
  await logAudit({ action: 'store_updated', user: req.user,
    description: `Organization ${organization._id} status changed to ${organization.status}`, req });
  sendSuccess(res, { organization });
});

export const updateStoreModules = asyncHandler(async (req, res, next) => {
  const { enabledModules } = req.body;
  const allowedModules = new Set([
    'pos', 'inventory', 'purchases', 'suppliers', 'packing', 'returns',
    'daily_closing', 'accounting', 'reports', 'storefront', 'coupons', 'offers',
  ]);
  if (!Array.isArray(enabledModules) || !enabledModules.every((module) => allowedModules.has(module))) {
    return next(new AppError('One or more modules are invalid.', 400));
  }
  const store = await Store.findByIdAndUpdate(
    req.params.id,
    { 'moduleSettings.enabledModules': enabledModules },
    { new: true }
  );
  if (!store) return next(new AppError('Store not found.', 404));
  disconnectTenantSockets(store._id);
  await logAudit({ tenantId: store._id, action: 'store_updated', user: req.user, description: `Modules updated: ${enabledModules.join(', ')}`, req });
  sendSuccess(res, { store });
});

export const updateStoreLimits = asyncHandler(async (req, res, next) => {
  const updates = {};
  ['maxProducts', 'maxOrdersPerMonth', 'maxStaff', 'maxCustomers'].forEach((key) => {
    if (req.body[key] !== undefined) updates[`limits.${key}`] = req.body[key];
  });
  const store = await Store.findByIdAndUpdate(
    req.params.id,
    { $set: updates },
    { new: true, runValidators: true }
  );
  if (!store) return next(new AppError('Store not found.', 404));
  sendSuccess(res, { store });
});

export const logSupportAccess = asyncHandler(async (req, res, next) => {
  const { reason } = req.body;
  const store = await Store.findById(req.params.id);
  if (!store) return next(new AppError('Store not found.', 404));

  store.supportAccess.push({
    adminId: req.user._id,
    adminName: req.user.name,
    reason: reason || 'Support access',
    ip: req.ip || req.headers['x-forwarded-for'],
  });
  if (store.supportAccess.length > 100) store.supportAccess = store.supportAccess.slice(-100);
  await store.save();

  await logAudit({ tenantId: store._id, action: 'admin_login', user: req.user, description: `Support access by ${req.user.name}: ${reason || 'No reason given'}`, req });

  sendSuccess(res, { message: 'Access logged.' });
});

export const getSupportAccessLogs = asyncHandler(async (req, res, next) => {
  const store = await Store.findById(req.params.id).select('supportAccess name slug');
  if (!store) return next(new AppError('Store not found.', 404));
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const filter = { tenantId: store._id, action: 'admin_login', description: /^Support / };
  const [grantHistory, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .select('description performedBy createdAt').lean(),
    AuditLog.countDocuments(filter),
  ]);
  sendSuccess(res, { store, logs: store.supportAccess, grantHistory,
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) } });
});
