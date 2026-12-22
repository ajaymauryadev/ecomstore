import Product from '../../models/Product.js';
import Category from '../../models/Category.js';
import mongoose from 'mongoose';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { publicPaymentSettingsFor } from '../../utils/orderResponse.js';
import { parsePagination } from '../../utils/query.js';
import { escapeRegex } from '../../utils/query.js';
import { publicProduct } from '../../utils/publicProduct.js';
import { evaluateStoredPolicy } from '../../services/storePolicy.service.js';
import { findStore } from './shared.js';

export const getStorefrontInfo = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug);
  if (!store) return next(new AppError('Store not found.', 404));
  const orderingAvailable = (await evaluateStoredPolicy(store, { activity: 'order' })).allowed;
  sendSuccess(res, { store: {
    _id: store._id,
    name: store.name,
    slug: store.slug,
    branding: store.branding,
    contact: store.contact,
    paymentSettings: publicPaymentSettingsFor(store, 'upi_id'),
    settings: { currency: store.settings?.currency, timezone: store.settings?.timezone },
    deliverySettings: store.deliverySettings,
    taxSettings: {
      enableGST: store.taxSettings?.enableGST,
      cgstPercent: store.taxSettings?.cgstPercent,
      sgstPercent: store.taxSettings?.sgstPercent,
    },
    orderSettings: {
      isAcceptingOrders: orderingAvailable,
      allowGuest: false,
    },
  } });
});

export const getStorefrontCategories = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug);
  if (!store) return next(new AppError('Store not found.', 404));
  const categories = await Category.find({ tenantId: store._id, isActive: true })
    .sort({ sortOrder: 1, name: 1 })
    .select('name emoji image parentId');
  sendSuccess(res, { categories });
});

export const getStorefrontProducts = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug);
  if (!store) return next(new AppError('Store not found.', 404));

  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 24, maxLimit: 60 });

  const filter = {
    tenantId: store._id,
    isActive: true,
    isOnline: true,
    variants: { $elemMatch: { isActive: true, measurement: { $exists: false } } },
  };

  if (req.query.search) {
    const pattern = new RegExp(escapeRegex(String(req.query.search).trim().slice(0, 80)), 'i');
    filter.$or = [{ name: pattern }, { brand: pattern }, { tags: { $in: [pattern] } }, { 'variants.name': pattern }, { 'variants.barcode': pattern }];
  }
  if (req.query.categoryId && req.query.categoryId !== 'all') {
    if (!mongoose.isValidObjectId(req.query.categoryId)) return next(new AppError('Invalid category.', 400));
    const categories = await Category.find({ tenantId: store._id, isActive: true }).select('parentId').lean();
    const children = new Map();
    for (const category of categories) {
      const parent = String(category.parentId);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(String(category._id));
    }
    const selected = String(req.query.categoryId);
    const queue = categories.some((category) => String(category._id) === selected) ? [selected] : [];
    const ids = new Set(queue);
    for (let index = 0; index < queue.length; index += 1) {
      for (const id of children.get(queue[index]) || []) {
        if (!ids.has(id)) { ids.add(id); queue.push(id); }
      }
    }
    filter.categoryId = { $in: [...ids].map((id) => new mongoose.Types.ObjectId(id)) };
  }
  if (req.query.featured === 'true') filter.isFeatured = true;
  if (req.query.inStock === 'true') filter.variants.$elemMatch.stock = { $gt: 0 };
  if (req.query.offer === 'true') {
    filter.$expr = { $anyElementTrue: { $map: {
      input: '$variants', as: 'variant', in: { $and: [
        { $eq: ['$$variant.isActive', true] },
        { $ne: [{ $ifNull: ['$$variant.offerPrice', null] }, null] },
        { $lt: ['$$variant.offerPrice', '$$variant.retailPrice'] },
        ...(req.query.inStock === 'true' ? [{ $gt: ['$$variant.stock', 0] }] : []),
      ] },
    } } };
  }

  const sort = req.query.sort === 'newest' ? { createdAt: -1, _id: 1 }
    : req.query.sort === 'name' ? { name: 1, _id: 1 }
    : { isFeatured: -1, updatedAt: -1, _id: 1 };

  // Match the card's default variant: first active pack in stock, otherwise first active pack.
  // Sorting uses its actual selling price after any offer.
  const priceSort = ['price_asc', 'price_desc'].includes(req.query.sort);
  const productQuery = priceSort ? Product.aggregate([
    { $match: filter },
    { $addFields: { _catalogVariant: { $let: {
      vars: { active: { $filter: { input: '$variants', as: 'variant', cond: { $and: [
        { $eq: ['$$variant.isActive', true] }, { $eq: [{ $ifNull: ['$$variant.measurement', null] }, null] },
      ] } } } },
      in: { $ifNull: [
        { $arrayElemAt: [{ $filter: { input: '$$active', as: 'variant', cond: { $gt: ['$$variant.stock', 0] } } }, 0] },
        { $arrayElemAt: ['$$active', 0] },
      ] },
    } } } },
    { $addFields: { _catalogPrice: { $ifNull: ['$_catalogVariant.offerPrice', '$_catalogVariant.retailPrice'] } } },
    { $sort: { _catalogPrice: req.query.sort === 'price_asc' ? 1 : -1, _id: 1 } },
    { $skip: skip }, { $limit: limit },
    { $project: { _catalogPrice: 0, _catalogVariant: 0, tenantId: 0 } },
  ]).then((rows) => Product.populate(rows.map((row) => Product.hydrate(row)), { path: 'categoryId', select: 'name emoji' }))
    : Product.find(filter).sort(sort).skip(skip).limit(limit)
      .populate('categoryId', 'name emoji').select('-tenantId');

  const [products, total] = await Promise.all([
    productQuery,
    Product.countDocuments(filter),
  ]);

  sendPaginated(res, products.map(publicProduct), total, page, limit);
});

export const getStorefrontProduct = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug);
  if (!store) return next(new AppError('Store not found.', 404));

  const product = await Product.findOne({
    _id: req.params.productId,
    tenantId: store._id,
    isActive: true,
    isOnline: true,
    variants: { $elemMatch: { isActive: true, measurement: { $exists: false } } },
  }).populate('categoryId', 'name emoji').select('-tenantId');

  if (!product) return next(new AppError('Product not found.', 404));

  const related = await Product.find({
    tenantId: store._id,
    categoryId: product.categoryId,
    _id: { $ne: product._id },
    isActive: true,
    isOnline: true,
    variants: { $elemMatch: { isActive: true, measurement: { $exists: false } } },
  }).limit(8).select('name images variants brand categoryId isFeatured').lean({ virtuals: true });

  sendSuccess(res, { product: publicProduct(product), related: related.map(publicProduct) });
});

export const getCartProducts = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug);
  if (!store) return next(new AppError('Store not found.', 404));

  const products = await Product.find({
    _id: { $in: req.body.productIds },
    tenantId: store._id,
    isActive: true,
    isOnline: true,
  }).select('name images variants');

  sendSuccess(res, {
    products: products.map(({ _id, name, mainImage, variants }) => ({
      _id,
      name,
      mainImage,
      variants: variants.filter((variant) => variant.isActive && !variant.measurement).map((variant) => ({
        _id: variant._id,
        name: variant.name,
        unit: variant.unit,
        stock: variant.stock,
        retailPrice: variant.retailPrice,
        offerPrice: variant.offerPrice,
      })),
    })),
  });
});

/* ─────────────────────────────────────────────────────
   CUSTOMER AUTH (store-scoped)
   ──────────────────────────────────────────────────── */
