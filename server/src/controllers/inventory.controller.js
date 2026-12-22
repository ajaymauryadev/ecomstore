import mongoose from 'mongoose';
import Product from '../models/Product.js';
import StockLedger, { ADJUSTMENT_REASONS } from '../models/StockLedger.js';
import { AppError } from '../utils/AppError.js';
import { emitToTenantPermission } from '../config/socket.js';
import { notifyAdmin } from '../services/notification.service.js';
import { logAudit } from '../services/audit.service.js';
import { submitMutation } from '../services/mutationSubmission.service.js';
import { assertPositiveInteger } from '../utils/money.js';
import { assertLegacyCountVariant, assertLegacyQuantityRequest, MAX_BASE_QUANTITY,
  safeBaseInteger } from '../utils/measurement.js';
import { escapeRegex, parsePagination } from '../utils/query.js';
import { inventoryStockExpression } from '../utils/inventoryQuery.js';
import { PERMISSIONS } from '../constants/permissions.js';

const stockDimension = { $ifNull: ['$variants.measurement.dimension', 'count'] };
const measured = { $ne: ['$variants.measurement.version', null] };
const inventoryValue = (kind) => ({ $cond: [measured,
  { $divide: [{ $multiply: ['$variants.stock', `$variants.measurement.rate.${kind}Minor`] },
    { $multiply: ['$variants.measurement.rate.basisQuantityBase', 100] }] },
  { $multiply: ['$variants.stock', `$variants.${kind === 'retail' ? 'retailPrice' : 'purchasePrice'}`] },
] });
const stockOfDimension = (dimension) => ({ $cond: [{ $eq: [stockDimension, dimension] }, '$variants.stock', 0] });
const missingCost = { $cond: [{ $and: [{ $gt: ['$variants.stock', 0] },
  { $eq: [{ $cond: [measured, '$variants.measurement.rate.purchaseMinor', '$variants.purchasePrice'] }, null] }] }, 1, 0] };

/* ─── Inventory dashboard ─────────────────────────── */
export const getInventoryDashboard = async (req, res, next) => {
  try {
    const tenantId = req.tenantId;

    // Aggregate all variant stock across products
    const [stats] = await Product.aggregate([
      { $match: { tenantId: new mongoose.Types.ObjectId(tenantId), isActive: true } },
      { $unwind: '$variants' },
      { $match: { 'variants.isActive': true } },
      {
        $group: {
          _id: null,
          totalProducts: { $addToSet: '$_id' },
          totalVariants: { $sum: 1 },
          totalStockUnits: { $sum: stockOfDimension('count') },
          totalStockMassBase: { $sum: stockOfDimension('mass') },
          totalStockVolumeBase: { $sum: stockOfDimension('volume') },
          knownStockValue: { $sum: inventoryValue('purchase') },
          unknownCostVariants: { $sum: missingCost },
          totalRetailValue: { $sum: inventoryValue('retail') },
          outOfStockCount: { $sum: { $cond: [{ $lte: ['$variants.stock', 0] }, 1, 0] } },
          lowStockCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gt: ['$variants.stock', 0] },
                    { $lte: ['$variants.stock', '$variants.lowStockLimit'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $project: {
          totalProducts: { $size: '$totalProducts' },
          totalVariants: 1,
          totalStockUnits: 1,
          totalStockMassBase: 1,
          totalStockVolumeBase: 1,
          knownStockValue: { $round: ['$knownStockValue', 2] },
          unknownCostVariants: 1,
          totalStockValue: { $cond: [{ $gt: ['$unknownCostVariants', 0] }, null,
            { $round: ['$knownStockValue', 2] }] },
          totalRetailValue: { $round: ['$totalRetailValue', 2] },
          outOfStockCount: 1,
          lowStockCount: 1,
          potentialProfit: { $cond: [{ $gt: ['$unknownCostVariants', 0] }, null,
            { $round: [{ $subtract: ['$totalRetailValue', '$knownStockValue'] }, 2] }] },
        },
      },
    ]);

    res.json({ success: true, data: { stats: stats || {} } });
  } catch (err) { next(err); }
};

/* ─── Get all products with stock info ────────────── */
export const getInventoryList = async (req, res, next) => {
  try {
    const {
      categoryId, stockStatus, search,
    } = req.query;
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 30, maxLimit: 100 });

    const filter = { tenantId: req.tenantId, isActive: true };
    if (categoryId) filter.categoryId = categoryId;
    if (search) {
      const regex = new RegExp(escapeRegex(String(search).trim().slice(0, 80)), 'i');
      filter.$or = [{ name: regex }, { brand: regex }];
    }

    const stockExpression = inventoryStockExpression(stockStatus);
    if (stockExpression) filter.$expr = stockExpression;
    const [products, total] = await Promise.all([
      Product.find(filter)
        .select('name brand categoryId images variants isActive')
        .populate({ path: 'categoryId', select: 'name emoji', match: { tenantId: req.tenantId } })
        .sort({ name: 1, _id: 1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);
    // Mongoose's built-in lean() does not execute schema virtuals.
    const paginated = products.map((product) => ({ ...product,
      mainImage: product.images?.find((image) => image.isMain)?.url ?? product.images?.[0]?.url ?? null,
    }));

    res.json({
      success: true,
      data: { products: paginated },
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) { next(err); }
};

/* ─── Low stock page ──────────────────────────────── */
export const getLowStockProducts = async (req, res, next) => {
  try {
    const products = await Product.aggregate([
      { $match: { tenantId: new mongoose.Types.ObjectId(req.tenantId), isActive: true } },
      { $unwind: '$variants' },
      {
        $match: {
          'variants.isActive': true,
          $expr: {
            $and: [
              { $gte: ['$variants.stock', 0] },
              { $lte: ['$variants.stock', '$variants.lowStockLimit'] },
            ],
          },
        },
      },
      {
        $lookup: {
          from: 'categories',
          localField: 'categoryId',
          foreignField: '_id',
          as: 'category',
        },
      },
      { $unwind: { path: '$category', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          name: 1,
          brand: 1,
          images: 1,
          'category.name': 1,
          'category.emoji': 1,
          variant: '$variants',
        },
      },
      { $sort: { 'variants.stock': 1 } },
    ]);

    res.json({ success: true, data: { products } });
  } catch (err) { next(err); }
};

/* ─── Stock adjustment ────────────────────────────── */
export const adjustStock = async (req, res, next) => {
  try {
    const { productId, variantId, adjustmentType, quantity, reason, note } = req.body;
    if (req.body.quantityBase == null) assertLegacyQuantityRequest(req.body);
    if (!mongoose.isValidObjectId(productId) || !mongoose.isValidObjectId(variantId)) {
      throw new AppError('A valid product and variant are required.', 400);
    }
    if (!ADJUSTMENT_REASONS.includes(reason)) throw new AppError('Invalid adjustment reason.', 400);
    if (!['add', 'remove'].includes(adjustmentType)) throw new AppError('Invalid adjustment type.', 400);
    const measuredRequest = req.body.quantityBase != null;
    const qty = measuredRequest ? safeBaseInteger(req.body.quantityBase, 'quantityBase')
      : assertPositiveInteger(quantity, 'quantity', 1_000_000);
    if (measuredRequest && quantity != null) throw new AppError('Choose canonical or count quantity.', 400);

    let details;
    const { record: result, replayed } = await submitMutation({ req, Model: StockLedger }, async (session) => {
      const product = await Product.findOne({
        _id: productId, tenantId: req.tenantId, 'variants._id': variantId,
      }).session(session);
      const variant = product?.variants.id(variantId);
      if (!variant) throw new AppError('Product variant not found.', 404);
      if (measuredRequest) {
        if (!variant.measurement || qty % variant.measurement.incrementBase) {
          throw new AppError('Measured stock adjustment has an invalid dimension or increment.', 400);
        }
      } else assertLegacyCountVariant(variant);
      const balanceBefore = variant.stock;
      const quantityChange = adjustmentType === 'add' ? qty : -qty;
      if (!Number.isSafeInteger(balanceBefore + quantityChange) || balanceBefore + quantityChange > MAX_BASE_QUANTITY) {
        throw new AppError('Adjusted stock exceeds the supported range.', 400);
      }
      const filter = { _id: productId, tenantId: req.tenantId, 'variants._id': variantId };
      if (adjustmentType === 'remove') {
        filter.variants = { $elemMatch: { _id: variantId, stock: { $gte: qty } } };
      }
      const update = await Product.updateOne(
        filter,
        { $inc: { 'variants.$[variant].stock': quantityChange } },
        { arrayFilters: [{ 'variant._id': variantId }], session }
      );
      if (update.modifiedCount !== 1) throw new AppError('Insufficient stock for this adjustment.', 409);
      const balanceAfter = balanceBefore + quantityChange;
      const [ledger] = await StockLedger.create([{
        tenantId: req.tenantId,
        productId,
        variantId,
        movementType: adjustmentType === 'add' ? 'ADJUSTMENT_ADD' : 'ADJUSTMENT_REMOVE',
        ...(measuredRequest && { quantityBasis: { version: 2,
          dimension: variant.measurement.dimension, baseUnit: variant.measurement.baseUnit } }),
        quantityChange,
        balanceBefore,
        balanceAfter,
        referenceType: 'StockAdjustment',
        reason,
        note: String(note || '').trim().slice(0, 500),
        createdBy: req.user._id,
      }], { session });
      details = {
        productId: product._id,
        productName: product.name,
        variantId: variant._id,
        variantName: variant.name,
        lowStockLimit: variant.lowStockLimit,
        balanceAfter,
        quantityChange,
      };
      if (balanceAfter > 0 && balanceAfter <= variant.lowStockLimit) {
        await notifyAdmin(req.tenantId, 'low_stock', 'Low Stock Alert',
          `${product.name} (${variant.name}) is low on stock`, details, session);
      }
      await logAudit({
        tenantId: req.tenantId,
        action: 'stock_adjusted',
        user: req.user,
        resource: { type: 'Product', id: details.productId, label: `${details.productName} (${details.variantName})` },
        description: `${adjustmentType} ${qty} ${measuredRequest ? variant.measurement.baseUnit : 'units'} - ${reason}`,
        req, session,
      });
      return ledger;
    });

    if (!replayed && details.balanceAfter > 0 && details.balanceAfter <= details.lowStockLimit) {
      try { emitToTenantPermission(req.tenantId.toString(), PERMISSIONS.INVENTORY_VIEW, 'stock:low', details); }
      catch { /* The committed inbox and revision recover a missed hint. */ }
    }
    res.json({
      success: true,
      data: { stock: result.balanceAfter, quantityChange: result.quantityChange },
      message: 'Stock adjusted successfully.',
    });
  } catch (error) {
    next(error);
  }
};

export const getStockLedger = async (req, res, next) => {
  try {
    const { productId } = req.params;
    const { variantId, movementType } = req.query;
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 30, maxLimit: 100 });

    const filter = { tenantId: req.tenantId, productId };
    if (variantId) filter.variantId = variantId;
    if (movementType) filter.movementType = movementType;

    const history = (hint = false) => {
      const query = StockLedger.find(filter)
        .populate('createdBy', 'name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean();
      return hint ? query.hint('stock_ledger_product_history') : query;
    };
    // A cached first-page plan can repeatedly trial competing indexes on a
    // deep page. Pin only the measured, unfiltered product history shape.
    const entriesQuery = !variantId && !movementType ? history(true).catch(error => {
      // Existing installations may not have built the additive index yet.
      // Preserve their original query rather than turning the view into a 500.
      if ([2, 27].includes(error.code) && /hint.*index|index.*hint/i.test(error.message)) return history();
      throw error;
    }) : history();
    const [entries, total] = await Promise.all([
      entriesQuery,
      StockLedger.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: { entries },
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) { next(err); }
};

/* ─── Stock value report ──────────────────────────── */
export const getStockValueReport = async (req, res, next) => {
  try {
    const { categoryId } = req.query;
    const matchFilter = {
      tenantId: new mongoose.Types.ObjectId(req.tenantId),
      isActive: true,
    };
    if (categoryId) matchFilter.categoryId = new mongoose.Types.ObjectId(categoryId);

    const report = await Product.aggregate([
      { $match: matchFilter },
      { $unwind: '$variants' },
      { $match: { 'variants.isActive': true, 'variants.stock': { $gt: 0 } } },
      {
        $lookup: {
          from: 'categories',
          localField: 'categoryId',
          foreignField: '_id',
          as: 'category',
        },
      },
      { $unwind: { path: '$category', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: '$categoryId',
          categoryName: { $first: '$category.name' },
          categoryEmoji: { $first: '$category.emoji' },
          totalStockUnits: { $sum: stockOfDimension('count') },
          totalStockMassBase: { $sum: stockOfDimension('mass') },
          totalStockVolumeBase: { $sum: stockOfDimension('volume') },
          knownStockValue: { $sum: inventoryValue('purchase') },
          unknownCostVariants: { $sum: missingCost },
          totalRetailValue: { $sum: inventoryValue('retail') },
          productCount: { $addToSet: '$_id' },
          variantCount: { $sum: 1 },
        },
      },
      {
        $project: {
          categoryName: 1,
          categoryEmoji: 1,
          totalStockUnits: 1,
          totalStockMassBase: 1,
          totalStockVolumeBase: 1,
          knownStockValue: { $round: ['$knownStockValue', 2] },
          unknownCostVariants: 1,
          totalStockValue: { $cond: [{ $gt: ['$unknownCostVariants', 0] }, null,
            { $round: ['$knownStockValue', 2] }] },
          totalRetailValue: { $round: ['$totalRetailValue', 2] },
          potentialProfit: { $cond: [{ $gt: ['$unknownCostVariants', 0] }, null,
            { $round: [{ $subtract: ['$totalRetailValue', '$knownStockValue'] }, 2] }] },
          productCount: { $size: '$productCount' },
          variantCount: 1,
        },
      },
      { $sort: { totalStockValue: -1 } },
    ]);

    res.json({ success: true, data: { report } });
  } catch (err) { next(err); }
};
