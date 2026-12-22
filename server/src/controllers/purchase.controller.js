import mongoose from 'mongoose';
import PurchaseEntry from '../models/PurchaseEntry.js';
import Product from '../models/Product.js';
import StockLedger from '../models/StockLedger.js';
import Supplier from '../models/Supplier.js';
import { AppError } from '../utils/AppError.js';
import { emitToTenantPermission } from '../config/socket.js';
import { logAudit } from '../services/audit.service.js';
import { submitMutation } from '../services/mutationSubmission.service.js';
import { PAYMENT_METHODS, postSupplierPayment, recordPurchaseOpening } from '../services/supplierAccounting.service.js';
import { assertPositiveInteger, fromMinorUnits, toMinorUnits } from '../utils/money.js';
import { escapeRegex, parsePagination } from '../utils/query.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { assertLegacyCountVariant, assertLegacyQuantityRequest, amountForQuantity,
  MAX_BASE_QUANTITY, packageToBase, safeBaseInteger, safeMinorInteger } from '../utils/measurement.js';

/* ─── Helper: update stock + create ledger entry ──── */
async function applyPurchaseStock(items, tenantId, userId, purchaseId, session) {
  const ledgerEntries = [];

  for (const item of items) {
    const product = await Product.findOne({ _id: item.productId, tenantId }).session(session);
    if (!product) throw new AppError(`Product ${item.productId} not found`, 404);

    const variant = product.variants.id(item.variantId);
    if (!variant) throw new AppError(`Variant ${item.variantId} not found in product`, 404);
    if (variant.measurement && item.quantityBasis?.dimension !== variant.measurement.dimension) {
      throw new AppError('Purchase quantity does not match the measured stock dimension.', 400);
    }
    if (!variant.measurement) assertLegacyCountVariant(variant);

    const balanceBefore = variant.stock;
    const newStock = balanceBefore + item.quantity;
    if (!Number.isSafeInteger(newStock) || newStock > MAX_BASE_QUANTITY) throw new AppError('Purchase stock exceeds the supported range.', 400);

    // Update selling price if provided
    if (item.sellingPrice && !variant.measurement) {
      variant.retailPrice = item.sellingPrice;
    }

    if (variant.measurement) {
      const costRate = item.quantityBasis.rateMinor;
      variant.measurement.rate.purchaseMinor = costRate;
      variant.purchasePrice = fromMinorUnits(costRate);
    }

    variant.stock = newStock;
    await product.save({ session });

    const ledger = await StockLedger.create([{
      tenantId,
      productId: item.productId,
      variantId: item.variantId,
      movementType: 'PURCHASE_IN',
      ...(item.quantityBasis && { quantityBasis: { version: 2,
        dimension: item.quantityBasis.dimension, baseUnit: item.quantityBasis.baseUnit } }),
      quantityChange: +item.quantity,
      balanceBefore,
      balanceAfter: newStock,
      referenceId: purchaseId,
      referenceType: 'PurchaseEntry',
      note: item.note || '',
      createdBy: userId,
    }], { session });

    item.ledgerEntryId = ledger[0]._id;

    // Snapshot product/variant names
    item.productName = product.name;
    item.variantName = variant.name;
    item.unit = variant.unit;

    ledgerEntries.push({ product, variant, newStock });
  }

  return ledgerEntries;
}

/* ─── Create purchase entry ───────────────────────── */
export const createPurchase = async (req, res, next) => {
  try {
    const {
      supplierId, supplierName, invoiceNumber, purchaseDate,
      vehicleType, vehicleNumber, items, paidAmount = 0,
      paymentMethod = 'cash', note,
    } = req.body;
    if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
      throw new AppError('A purchase must contain between 1 and 100 items.', 400);
    }
    if (!['cash', 'upi', 'bank_transfer', 'cheque', 'credit'].includes(paymentMethod)) {
      throw new AppError('Invalid purchase payment method.', 400);
    }
    const seen = new Set();
    const normalizedItems = items.map((item, index) => {
      if (!mongoose.isValidObjectId(item.productId) || !mongoose.isValidObjectId(item.variantId)) {
        throw new AppError(`Purchase item ${index + 1} is invalid.`, 400);
      }
      const key = `${item.productId}:${item.variantId}`;
      if (seen.has(key)) throw new AppError('Purchase variants must be unique.', 400);
      seen.add(key);
      if (item.quantityBase != null || item.packageCount != null) {
        if (item.quantity != null || item.purchasePrice != null || item.sellingPrice != null || item.quantityBasis != null) {
          throw new AppError('Measured purchases require canonical quantity and rate fields.', 400);
        }
        if (item.quantityBase != null && item.packageCount != null) throw new AppError('Choose loose quantity or explicit package conversion.', 400);
        const quantity = item.quantityBase == null ? undefined : safeBaseInteger(item.quantityBase, `items[${index}].quantityBase`);
        const packageCount = item.packageCount == null ? undefined : safeBaseInteger(item.packageCount, 'package count');
        if (packageCount != null && !mongoose.isValidObjectId(item.packageVariantId)) throw new AppError('Choose a valid source package variant.', 400);
        const purchaseRateMinor = safeMinorInteger(item.purchaseRateMinor, 'purchase rate');
        return { productId: item.productId, variantId: item.variantId, quantity, packageCount,
          packageVariantId: item.packageVariantId, purchaseRateMinor };
      }
      assertLegacyQuantityRequest(item);
      const quantity = assertPositiveInteger(item.quantity, `items[${index}].quantity`, 1_000_000);
      const purchasePrice = fromMinorUnits(toMinorUnits(item.purchasePrice, 'purchase price', { allowZero: false }));
      const sellingPrice = item.sellingPrice == null
        ? undefined
        : fromMinorUnits(toMinorUnits(item.sellingPrice, 'selling price', { allowZero: false }));
      return { ...item, quantity, purchasePrice, sellingPrice };
    });
    const paidMinor = toMinorUnits(paidAmount, 'paid amount');
    if (paidMinor > 0 && !PAYMENT_METHODS.includes(paymentMethod)) {
      throw new AppError('Choose the actual payment method for any amount paid.', 400);
    }

    let stockUpdates = [];
    const { record: savedPurchase, replayed } = await submitMutation({ req, Model: PurchaseEntry }, async (session) => {
      const purchaseItems = [];
      for (const item of normalizedItems) {
        if (item.purchaseRateMinor == null) { purchaseItems.push(item); continue; }
        const product = await Product.findOne({ _id: item.productId, tenantId: req.tenantId,
          'variants._id': item.variantId }).session(session);
        const variant = product?.variants.id(item.variantId);
        if (!variant?.measurement) throw new AppError('Measured purchase variant was not found.', 409);
        const measurement = variant.measurement;
        let quantity = item.quantity;
        if (item.packageCount != null) {
          const packageVariant = product.variants.id(item.packageVariantId);
          if (!packageVariant || packageVariant.measurement ||
              packageVariant.packageContent?.dimension !== measurement.dimension ||
              packageVariant.packageContent?.baseUnit !== measurement.baseUnit) {
            throw new AppError('Source package content does not match the loose stock dimension.', 400);
          }
          quantity = packageToBase(item.packageCount, packageVariant.packageContent);
        }
        const lineMinor = amountForQuantity({ quantityBase: quantity,
          basisQuantityBase: measurement.rate.basisQuantityBase, rateMinor: item.purchaseRateMinor,
          incrementBase: measurement.incrementBase });
        purchaseItems.push({ productId: item.productId, variantId: item.variantId,
          quantity, purchasePrice: fromMinorUnits(item.purchaseRateMinor),
          quantityBasis: { version: 2, dimension: measurement.dimension, baseUnit: measurement.baseUnit,
            quantityBase: quantity, incrementBase: measurement.incrementBase,
            rateBasisQuantityBase: measurement.rate.basisQuantityBase, rateMinor: item.purchaseRateMinor,
            lineMinor, costMinor: lineMinor, measurementStatus: 'measured' } });
      }
      const expectedTotalMinor = purchaseItems.reduce((sum, item) => sum +
        (item.quantityBasis?.lineMinor ?? toMinorUnits(item.purchasePrice, 'purchase price') * item.quantity), 0);
      if (!Number.isSafeInteger(expectedTotalMinor) || expectedTotalMinor <= 0) {
        throw new AppError('Purchase total is outside the supported range.', 400);
      }
      if (paidMinor > expectedTotalMinor) throw new AppError('Paid amount exceeds purchase total.', 400);
      const supplier = supplierId
      ? await Supplier.findOne({ _id: supplierId, tenantId: req.tenantId }).session(session) : null;
      if (supplierId && !supplier) throw new AppError('Supplier not found.', 404);
      const [purchase] = await PurchaseEntry.create([{
        tenantId: req.tenantId,
        supplierId,
        supplierName: String(supplierName || '').trim().slice(0, 120),
        invoiceNumber: String(invoiceNumber || '').trim().slice(0, 100),
        purchaseDate,
        vehicleType,
        vehicleNumber: String(vehicleNumber || '').trim().slice(0, 40),
        items: purchaseItems,
        legacyPaidAmount: 0,
        paymentMethod,
        note: String(note || '').trim().slice(0, 500),
        createdBy: req.user._id,
        isStockUpdated: false,
      }], { session });
      stockUpdates = await applyPurchaseStock(
        purchase.items, req.tenantId, req.user._id, purchase._id, session
      );
      purchase.isStockUpdated = true;
      purchase.markModified('items');
      await purchase.save({ session });
      await recordPurchaseOpening({ purchase, supplier, paidMinor, method: paymentMethod, recordedBy: req.user._id, session });
      await logAudit({
        tenantId: req.tenantId,
        action: 'purchase_added',
        user: req.user,
        resource: { type: 'PurchaseEntry', id: purchase._id, label: supplierName || 'Direct purchase' },
        description: `Purchase ${purchase.invoiceNumber || purchase._id} added`,
        req, session,
      });
      return purchase;
    });

    for (const { product, variant, newStock } of replayed ? [] : stockUpdates) {
      if (newStock <= variant.lowStockLimit) {
        try { emitToTenantPermission(req.tenantId.toString(), PERMISSIONS.INVENTORY_VIEW, 'stock:low', {
          productId: product._id,
          productName: product.name,
          variantId: variant._id,
          variantName: variant.name,
          stock: newStock,
          lowStockLimit: variant.lowStockLimit,
        }); } catch { /* Durable revisions recover a missed socket hint. */ }
      }
    }
    const populated = await PurchaseEntry.findById(savedPurchase._id)
      .populate('supplierId', 'name phone')
      .populate('createdBy', 'name');

    res.status(replayed ? 200 : 201).json({ success: true, data: { purchase: populated } });
  } catch (error) {
    next(error);
  }
};

export const getPurchases = async (req, res, next) => {
  try {
    const {
      supplierId, paymentStatus, startDate, endDate,
      search,
    } = req.query;
    const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });

    const filter = { tenantId: req.tenantId };
    if (supplierId) filter.supplierId = supplierId;
    if (paymentStatus) filter.paymentStatus = paymentStatus;
    if (startDate || endDate) {
      filter.purchaseDate = {};
      if (startDate) filter.purchaseDate.$gte = new Date(startDate);
      if (endDate) filter.purchaseDate.$lte = new Date(endDate);
    }
    if (search) {
      const regex = new RegExp(escapeRegex(String(search).trim().slice(0, 80)), 'i');
      filter.$or = [{ invoiceNumber: regex }, { supplierName: regex }];
    }

    const [purchases, total] = await Promise.all([
      PurchaseEntry.find(filter)
        .populate('supplierId', 'name phone')
        .populate('createdBy', 'name')
        .sort({ purchaseDate: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      PurchaseEntry.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: { purchases },
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) { next(err); }
};

/* ─── Get single purchase ─────────────────────────── */
export const getPurchase = async (req, res, next) => {
  try {
    const purchase = await PurchaseEntry.findOne({ _id: req.params.id, tenantId: req.tenantId })
      .populate('supplierId', 'name phone address gstNumber')
      .populate('createdBy', 'name');
    if (!purchase) return next(new AppError('Purchase not found', 404));
    res.json({ success: true, data: { purchase } });
  } catch (err) { next(err); }
};

/* ─── Record payment on a purchase ───────────────── */
export const recordPurchasePayment = async (req, res, next) => {
  try {
    const { purchase, payment } = await postSupplierPayment({ req, purchaseId: req.params.id });
    res.json({ success: true, data: { purchase, payment }, message: 'Payment recorded.' });
  } catch (error) {
    next(error);
  }
};

export const getPurchaseStats = async (req, res, next) => {
  try {
    const { startDate, endDate } = req.query;
    const dateFilter = {};
    if (startDate) dateFilter.$gte = new Date(startDate);
    if (endDate) dateFilter.$lte = new Date(endDate);

    const matchStage = { tenantId: new mongoose.Types.ObjectId(req.tenantId) };
    if (Object.keys(dateFilter).length) matchStage.purchaseDate = dateFilter;

    const [stats] = await PurchaseEntry.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: null,
          totalPurchases: { $sum: 1 },
          totalAmount: { $sum: '$totalAmount' },
          totalPaid: { $sum: '$paidAmount' },
          totalPending: { $sum: '$pendingAmount' },
          unpaidCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'UNPAID'] }, 1, 0] } },
          partialCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'PARTIAL'] }, 1, 0] } },
        },
      },
    ]);

    res.json({ success: true, data: { stats: stats || {} } });
  } catch (err) { next(err); }
};
