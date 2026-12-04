import Store from '../../models/Store.js';
import Product from '../../models/Product.js';
import User from '../../models/User.js';
import { customerProfile, customerIdentityForPhone, scopedCustomer } from '../../services/customerProfile.service.js';
import RefreshToken from '../../models/RefreshToken.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { generateTokens, hashToken, setRefreshCookie, getTokenExpiry, verifyRefreshToken } from '../../utils/jwt.js';
import { runInTransaction } from '../../utils/transaction.js';
import { publicProduct } from '../../utils/publicProduct.js';
import { findStore } from './shared.js';

const saveRefreshToken = async (userId, rawToken, req, session) => {
  const values = {
    userId,
    token: hashToken(rawToken),
    expiresAt: getTokenExpiry(rawToken),
    sessionId: verifyRefreshToken(rawToken).sessionId,
    userAgent: req.headers['user-agent'],
    ip: req.ip,
  };
  if (session) return RefreshToken.create([values], { session });
  return RefreshToken.create(values);
};

/* ─────────────────────────────────────────────────────
   CUSTOMER AUTH AND PROFILE
   ──────────────────────────────────────────────────── */

const reserveCustomerSlot = async (store, session) => {
  const activeCustomers = await User.countDocuments({
    tenantId: store._id, role: 'customer', isActive: true,
  }).session(session);
  await Store.updateOne(
    { _id: store._id, customerCount: { $exists: false } },
    { $set: { customerCount: activeCustomers } }, { session }
  );
  const capacity = await Store.updateOne({
    _id: store._id,
    $expr: { $lt: ['$customerCount', '$limits.maxCustomers'] },
  }, { $inc: { customerCount: 1 } }, { session });
  if (capacity.modifiedCount !== 1) {
    throw new AppError('This store has reached its customer account limit.', 409);
  }
};

export const customerRegister = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug);
  if (!store) return next(new AppError('Store not found.', 404));

  const { name, phone, password, email } = req.body;
  if (!name || !phone || !password) return next(new AppError('Name, phone, and password are required.', 400));
  if (!/^[6-9]\d{9}$/.test(phone)) return next(new AppError('Enter a valid 10-digit Indian mobile number.', 400));
  if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
    return next(new AppError('Password must be between 10 and 128 characters.', 400));
  }
  const cleanName = String(name).trim().slice(0, 80);
  const cleanEmail = email ? String(email).trim().toLowerCase().slice(0, 254) : undefined;
  if (!cleanName) return next(new AppError('Name is required.', 400));
  if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return next(new AppError('Enter a valid email address.', 400));
  }

  const identity = await customerIdentityForPhone(phone, password, store._id);
  if (identity.conflict) return next(new AppError('Customer records need explicit identity resolution.', 409));
  if (identity.user && !identity.user.isActive) {
    return next(new AppError('Account is disabled. Contact support.', 403));
  }
  if (identity.user && String(identity.user.tenantId) === String(store._id)) {
    return next(new AppError('Phone number already registered at this store.', 409));
  }
  if (!identity.user && await User.exists({ phone, role: 'customer' })) {
    return next(new AppError('Phone number already registered. Sign in with its password.', 409));
  }
  if (cleanEmail && await User.exists({ email: cleanEmail, _id: { $ne: identity.user?._id } })) {
    return next(new AppError('Email is already registered.', 409));
  }

  const result = await runInTransaction(async (session) => {
    await reserveCustomerSlot(store, session);
    const user = identity.user || (await User.create([{
      name: cleanName, phone, password, email: cleanEmail,
      role: 'customer', tenantId: store._id,
    }], { session }))[0];
    const profile = await customerProfile(user, store._id, { create: true, session });
    const tokens = generateTokens(user, { storeId: store._id });
    await saveRefreshToken(user._id, tokens.refreshToken, req, session);
    return { user, profile, ...tokens };
  }, { req });
  const { user, profile, accessToken, refreshToken } = result;
  setRefreshCookie(res, refreshToken);

  const userObj = scopedCustomer(user, store._id, profile);

  sendSuccess(res, { user: userObj, accessToken, store: { _id: store._id, name: store.name, slug: store.slug } }, 201);
});

export const customerLogin = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug, 'service');
  if (!store) return next(new AppError('Store not found.', 404));

  const { phone, password } = req.body;
  if (!phone || !password) return next(new AppError('Phone and password are required.', 400));

  const identity = await customerIdentityForPhone(phone, password, store._id);
  if (identity.conflict) return next(new AppError('Customer records need explicit identity resolution.', 409));
  const user = identity.user;
  if (!user) {
    return next(new AppError('Invalid phone number or password.', 401));
  }
  if (!user.isActive) return next(new AppError('Account is disabled. Contact the store.', 403));

  user.lastLogin = new Date();
  await user.save({ validateBeforeSave: false });

  const profile = await runInTransaction(async (session) => {
    const existing = await customerProfile(user, store._id, { session });
    if (existing) return existing;
    if (String(user.tenantId) !== String(store._id)) await reserveCustomerSlot(store, session);
    return customerProfile(user, store._id, { create: true, session });
  }, { req });
  const { accessToken, refreshToken } = generateTokens(user, { storeId: store._id });
  await saveRefreshToken(user._id, refreshToken, req);
  setRefreshCookie(res, refreshToken);

  const userObj = scopedCustomer(user, store._id, profile);

  sendSuccess(res, { user: userObj, accessToken, store: { _id: store._id, name: store.name, slug: store.slug } });
});

/* ─────────────────────────────────────────────────────
   CUSTOMER PROFILE
   ──────────────────────────────────────────────────── */

export const getCustomerProfile = asyncHandler(async (req, res, next) => {
  const user = await User.findById(req.user._id).select('-password');
  if (!user) return next(new AppError('User not found.', 404));
  const profile = await customerProfile(user, req.tenantId, { create: true });
  sendSuccess(res, { user: scopedCustomer(user, req.tenantId, profile) });
});

export const updateCustomerProfile = asyncHandler(async (req, res, _next) => {
  const { name, email } = req.body;
  const update = {};
  if (name) update.name = name;
  if (email) update.email = email;

  const user = await User.findByIdAndUpdate(req.user._id, update, { new: true, runValidators: true }).select('-password');
  const profile = await customerProfile(user, req.tenantId, { create: true });
  sendSuccess(res, { user: scopedCustomer(user, req.tenantId, profile) });
});

export const saveAddress = asyncHandler(async (req, res, next) => {
  const { label = 'Home', line1, landmark, city, state, pincode, isDefault = false, addressId } = req.body;
  if (!line1 || !city) return next(new AppError('Address line 1 and city are required.', 400));

  const user = await customerProfile(req.user, req.tenantId, { create: true });
  if (!user) return next(new AppError('Customer profile not found.', 404));

  if (isDefault) {
    user.savedAddresses.forEach((a) => { a.isDefault = false; });
  }

  if (addressId) {
    const addr = user.savedAddresses.id(addressId);
    if (!addr) return next(new AppError('Address not found.', 404));
    Object.assign(addr, { label, line1, landmark, city, state, pincode, isDefault });
  } else {
    if (user.savedAddresses.length >= 20) {
      return next(new AppError('A maximum of 20 saved addresses is allowed.', 409));
    }
    user.savedAddresses.push({ label, line1, landmark, city, state, pincode, isDefault: isDefault || user.savedAddresses.length === 0 });
  }

  await user.save();
  sendSuccess(res, { addresses: user.savedAddresses });
});

export const deleteAddress = asyncHandler(async (req, res, next) => {
  const user = await customerProfile(req.user, req.tenantId, { create: true });
  if (!user) return next(new AppError('Customer profile not found.', 404));
  user.savedAddresses = user.savedAddresses.filter((a) => a._id.toString() !== req.params.addressId);
  await user.save();
  sendSuccess(res, { addresses: user.savedAddresses });
});

export const toggleFavorite = asyncHandler(async (req, res, next) => {
  const { productId } = req.body;
  const available = await Product.exists({
    _id: productId, tenantId: req.tenantId, isActive: true, isOnline: true,
  });
  if (!available) return next(new AppError('Product not found.', 404));
  const user = await customerProfile(req.user, req.tenantId, { create: true });
  const idx = user.favoriteProductIds.findIndex((id) => id.toString() === productId);
  if (idx >= 0) user.favoriteProductIds.splice(idx, 1);
  else {
    if (user.favoriteProductIds.length >= 500) return next(new AppError('Favorites limit reached.', 409));
    user.favoriteProductIds.push(productId);
  }
  await user.save();
  sendSuccess(res, { favorites: user.favoriteProductIds, isFavorited: idx < 0 });
});

export const getFavorites = asyncHandler(async (req, res, _next) => {
  const user = await customerProfile(req.user, req.tenantId, { create: true });
  const products = await Product.find({
    _id: { $in: user.favoriteProductIds },
    tenantId: req.tenantId,
    isActive: true,
    isOnline: true,
  }).select('name images variants brand isFeatured categoryId').lean({ virtuals: true });
  sendSuccess(res, { products: products.map(publicProduct) });
});

/* ─────────────────────────────────────────────────────
   COUPON VALIDATION
   ──────────────────────────────────────────────────── */
