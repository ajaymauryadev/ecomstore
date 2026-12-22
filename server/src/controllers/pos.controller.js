import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Store from '../models/Store.js';
import Order from '../models/Order.js';
import CounterBill from '../models/CounterBill.js';
import UdharCustomer from '../models/UdharCustomer.js';
import User from '../models/User.js';
import { actorSnapshot, recordOrderAction } from '../utils/orderAttribution.js';
import { notifyStaff } from '../services/notification.service.js';
import { emitToWorkers } from '../config/socket.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess, sendPaginated } from '../utils/response.js';
import { emitToTenantPermission } from '../config/socket.js';
import { logAudit } from '../services/audit.service.js';
import { submitOrder } from '../services/orderSubmission.service.js';
import { evaluateStoredPolicy } from '../services/storePolicy.service.js';
import { reserveOrderStock } from '../services/stock.service.js';
import { transferBillReservation } from '../services/counterReservation.service.js';
import { recordUdharEntry, resolvePOSUdharCustomer } from '../services/udharLedger.service.js';
import { assertPositiveInteger, fromMinorUnits, toMinorUnits } from '../utils/money.js';
import { hasPermission, PERMISSIONS } from '../constants/permissions.js';
import { escapeRegex, parsePagination } from '../utils/query.js';
import { snapshotRefundLines } from '../utils/refundAmounts.js';
import { accountingDateFilter } from '../utils/accountingDay.js';
import { variantSellingPrice, calculateBillTotals } from '../services/pricing.service.js';
import { assertLegacyQuantityRequest, measuredLine, safeMinorInteger } from '../utils/measurement.js';

const safeEmit = (tenantId, event, data) => {
  try { emitToTenantPermission(tenantId, PERMISSIONS.ORDERS_VIEW, event, data); } catch {}
};

const VALID_PAYMENT_METHODS = new Set(['counter', 'upi_id', 'credit']);
const VALID_SALE_TYPES = new Set(['instant', 'parcha']);

const normalizeItems = (items) => {
  if (!Array.isArray(items) || items.length === 0 || items.length > 100) {
    throw new AppError('A POS sale must contain between 1 and 100 items.', 400);
  }
  const grouped = new Map();
  items.forEach((item, index) => {
    if (!mongoose.isValidObjectId(item?.productId) || !mongoose.isValidObjectId(item?.variantId)) {
      throw new AppError(`Item ${index + 1} has an invalid product or variant.`, 400);
    }
    const key = `${item.productId}:${item.variantId}`;
    const existing = grouped.get(key);
    if (item.quantityBase != null || item.amountMinor != null || item.actualQuantityBase != null) {
      if (existing) throw new AppError('Measured POS variants must be unique per bill.', 400);
      grouped.set(key, item);
      return;
    }
    assertLegacyQuantityRequest(item);
    const quantity = assertPositiveInteger(item.qty, `items[${index}].qty`, 1000);
    if (existing && item.price != null && existing.price != null && Number(item.price) !== Number(existing.price)) {
      throw new AppError('Duplicate POS items must use the same requested price.', 400);
    }
    const nextQuantity = (existing?.qty || 0) + quantity;
    if (nextQuantity > 1000) throw new AppError('Quantity per variant cannot exceed 1000.', 400);
    grouped.set(key, { ...item, qty: nextQuantity });
  });
  return [...grouped.values()];
};

export const createPOSOrder = asyncHandler(async (req, res, next) => {
  const {
    items,
    paymentMethod = 'counter',
    customerName,
    customerPhone,
    udharCustomerId,
    note = '',
    overallDiscount = 0,
    saleType = 'instant',
    payments,
    packingAssigneeId,
    billId,
    billVersion,
    counterPending = false,
  } = req.body;

  if (!VALID_PAYMENT_METHODS.has(paymentMethod)) return next(new AppError('Invalid POS payment method.', 400));
  if (!VALID_SALE_TYPES.has(saleType)) return next(new AppError('Invalid POS sale type.', 400));
  const { order, replayed } = await submitOrder({
    req, tenantId: req.tenantId, operation: 'pos',
  }, async (session, { orderSubmission }) => {
    let counterBill;
    if (billId) {
      if (!mongoose.isValidObjectId(billId) || !Number.isSafeInteger(billVersion) || !req.get('Idempotency-Key') || payments === undefined) {
        throw new AppError('A bill ID, version and action key are required.', 400);
      }
      counterBill = await CounterBill.findOne({ _id: billId, tenantId: req.tenantId, actorId: req.user._id }).session(session);
      if (!counterBill) throw new AppError('Bill not found.', 404);
      if (counterBill.status === 'finalized' || counterBill.status === 'void') throw new AppError('Bill is already closed.', 409);
      if (counterBill.version !== billVersion) throw new AppError('Bill changed on another device. Reload it.', 409);
      const submitted = normalizeItems(items).map((item) => ({
        productId: String(item.productId), variantId: String(item.variantId),
        ...Object.fromEntries(['qty', 'quantityBase', 'amountMinor', 'actualQuantityBase', 'confirmActualMeasurement', 'price']
          .filter((field) => item[field] !== undefined).map((field) => [field, item[field]])),
      }));
      const stored = counterBill.lines.map((line) => ({
        productId: String(line.productId), variantId: String(line.variantId),
        ...Object.fromEntries(['qty', 'quantityBase', 'amountMinor', 'actualQuantityBase', 'confirmActualMeasurement', 'price']
          .filter((field) => line[field] !== undefined).map((field) => [field, line[field]])),
      }));
      if (JSON.stringify(submitted) !== JSON.stringify(stored)) throw new AppError('Bill items changed. Save the bill before checkout.', 409);
      if (toMinorUnits(overallDiscount, 'overall discount') !== (counterBill.discountMinor || 0)) {
        throw new AppError('Bill discount changed. Reload it before checkout.', 409);
      }
      if (paymentMethod !== 'credit' && counterBill.displayName !== (customerName || '').trim()) {
        throw new AppError('Bill name changed. Reload it.', 409);
      }
    }
    if (counterPending && (!counterBill || saleType !== 'instant' || paymentMethod === 'credit' || payments === undefined || udharCustomerId)) {
      throw new AppError('Pending counter handover requires a bill and explicit payment amounts.', 400);
    }
    const currentStore = await Store.findById(req.tenantId).session(session);
    const decision = await evaluateStoredPolicy(currentStore, { activity: 'write', module: 'pos' });
    if (!decision.allowed) throw new AppError(decision.reason, decision.status);
    const udharCustomer = paymentMethod === 'credit'
    ? await resolvePOSUdharCustomer({
      tenantId: req.tenantId, customerId: udharCustomerId, phone: customerPhone, session,
    })
    : null;
    const customerInfo = udharCustomer
    ? { name: udharCustomer.name, phone: udharCustomer.phone }
    : { name: customerName || 'Walk-in Customer', ...(customerPhone && { phone: customerPhone }) };

    const normalizedItems = normalizeItems(items);
    const products = await Product.find({
      _id: { $in: [...new Set(normalizedItems.map((item) => item.productId))] },
      tenantId: req.tenantId,
      isActive: true,
    }).session(session);
    const productsById = new Map(products.map((product) => [String(product._id), product]));
    const enriched = [];
    for (const item of normalizedItems) {
      const product = productsById.get(String(item.productId));
      if (!product) throw new AppError('One or more POS products were not found.', 404);
      const variant = product.variants.id(item.variantId);
      if (!variant?.isActive) throw new AppError(`Variant not available for ${product.name}.`, 404);
      if (counterBill) {
        const quoted = counterBill.lines.find((line) => String(line.variantId) === String(item.variantId));
        const currentRate = variant.measurement
          ? variant.measurement.rate.offerMinor ?? variant.measurement.rate.retailMinor
          : variantSellingPrice(variant).priceMinor;
        if (!quoted || quoted.quotedRateMinor !== currentRate) {
          throw new AppError('Bill price changed. Reload the quote before checkout.', 409);
        }
      }
      if (variant.measurement) {
        if (saleType !== 'instant') throw new AppError('Measured packing is unavailable until measured fulfillment is supported.', 409);
        if (!req.get('Idempotency-Key') || payments === undefined) {
          throw new AppError('Measured sales require an idempotency key and explicit recorded payments.', 400);
        }
        const configuredRate = variant.measurement.rate.offerMinor ?? variant.measurement.rate.retailMinor;
        let selectedRate = configuredRate;
        if (item.rateMinor != null) {
          selectedRate = safeMinorInteger(item.rateMinor, 'measured rate');
          if (selectedRate < configuredRate && !hasPermission(req.user, PERMISSIONS.POS_DISCOUNT)) {
            throw new AppError('You do not have permission to discount POS items.', 403);
          }
          if (selectedRate > configuredRate && !hasPermission(req.user, PERMISSIONS.POS_PRICE_OVERRIDE)) {
            throw new AppError('You do not have permission to override POS prices.', 403);
          }
        }
        const owned = counterBill?.reservedLines?.find((line) => String(line.variantId) === String(item.variantId))?.quantity || 0;
        const basis = measuredLine({ ...variant.toObject(), stock: variant.stock + owned }, item, { rateMinor: selectedRate });
        enriched.push({ productId: product._id, variantId: variant._id, name: product.name,
          variantName: variant.name, unit: variant.unit,
          image: product.images?.find((image) => image.isMain)?.url ?? product.images?.[0]?.url,
          quantity: basis.quantityBase, quantityBasis: basis,
          mrp: fromMinorUnits(variant.measurement.rate.retailMinor), price: fromMinorUnits(selectedRate),
          unitCost: basis.costMinor == null ? null : fromMinorUnits(basis.costMinor),
          total: fromMinorUnits(basis.lineMinor) });
        continue;
      }
      assertLegacyQuantityRequest(item);
      const { priceMinor: baseMinor } = variantSellingPrice(variant);
      let sellingMinor = baseMinor;
      if (item.price != null) {
        const requestedMinor = toMinorUnits(item.price, `${product.name} requested price`, { allowZero: false });
        if (requestedMinor < baseMinor && !hasPermission(req.user, PERMISSIONS.POS_DISCOUNT)) {
          throw new AppError('You do not have permission to discount POS items.', 403);
        }
        if (requestedMinor > baseMinor && !hasPermission(req.user, PERMISSIONS.POS_PRICE_OVERRIDE)) {
          throw new AppError('You do not have permission to override POS prices.', 403);
        }
        sellingMinor = requestedMinor;
      }
      const totalMinor = sellingMinor * item.qty;
      if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0) throw new AppError('POS line total is invalid.', 400);
      enriched.push({
        productId: product._id,
        variantId: variant._id,
        name: product.name,
        variantName: variant.name,
        unit: variant.unit,
        image: product.images?.find((image) => image.isMain)?.url ?? product.images?.[0]?.url,
        quantity: item.qty,
        mrp: fromMinorUnits(toMinorUnits(variant.retailPrice, 'retail price', { allowZero: false })),
        price: fromMinorUnits(sellingMinor),
        unitCost: variant.purchasePrice ?? null,
        total: fromMinorUnits(totalMinor),
      });
    }

    const subtotalMinor = enriched.reduce((sum, item) => sum + (item.quantityBasis?.lineMinor ?? toMinorUnits(item.total)), 0);
    safeMinorInteger(subtotalMinor, 'POS subtotal');
    const discountMinor = toMinorUnits(overallDiscount, 'overall discount');
    if (discountMinor > 0 && !hasPermission(req.user, PERMISSIONS.POS_DISCOUNT)) {
      throw new AppError('You do not have permission to apply POS discounts.', 403);
    }
    if (discountMinor >= subtotalMinor) {
      throw new AppError('Overall discount must be less than the POS subtotal.', 400);
    }
    const { grandTotalMinor, ...pricing } = calculateBillTotals({ subtotalMinor, discountMinor });
    const cashMinor = payments === undefined ? (paymentMethod === 'counter' ? grandTotalMinor : 0)
    : toMinorUnits(payments.cash ?? 0, 'cash payment');
    const upiMinor = payments === undefined ? (paymentMethod === 'upi_id' ? grandTotalMinor : 0)
    : toMinorUnits(payments.upi ?? 0, 'UPI payment');
    const receivedMinor = cashMinor + upiMinor;
    if (!Number.isSafeInteger(receivedMinor) || receivedMinor > grandTotalMinor) {
      throw new AppError('Cash and UPI payments cannot exceed the bill total.', 400);
    }
    const pendingMinor = grandTotalMinor - receivedMinor;
    if (pendingMinor > 0 && !udharCustomer && !counterPending) {
      throw new AppError('Select an Udhar account for the unpaid amount.', 400);
    }
    const isInstant = saleType === 'instant';
    const soldAt = new Date();
    let packer = null;
    if (!isInstant) {
      const targetId = packingAssigneeId === undefined ? req.user._id : packingAssigneeId;
      if (targetId) {
        if (String(targetId) !== String(req.user._id) && !hasPermission(req.user, PERMISSIONS.ORDERS_ASSIGN)) {
          throw new AppError('You do not have permission to assign packing to another employee.', 403);
        }
        packer = await User.findOne({ _id: targetId, tenantId: req.tenantId, isActive: true,
          role: { $in: ['store_owner', 'staff', 'packer', 'delivery'] } }).session(session);
        if (!packer || !hasPermission(packer, PERMISSIONS.PACKING_PERFORM)) throw new AppError('Choose an active employee with packing permission.', 400);
      }
    }
    const createdOrder = new Order({
      tenantId: req.tenantId,
      orderType: 'counter',
      orderSubmission,
      ...(counterBill && { counterBillId: counterBill._id }),
      udharCustomerId: udharCustomer?._id,
      saleType,
      items: enriched,
      customerInfo,
      pricing,
      paymentMethod: pendingMinor > 0 && udharCustomer ? 'credit' : (upiMinor > 0 && cashMinor === 0 ? 'upi_id' : 'counter'),
      checkoutPayments: [
        ...(cashMinor > 0 ? [{ method: 'cash', amount: fromMinorUnits(cashMinor), paidAt: soldAt }] : []),
        ...(upiMinor > 0 ? [{ method: 'upi', amount: fromMinorUnits(upiMinor), paidAt: soldAt }] : []),
      ],
      udharAmount: fromMinorUnits(pendingMinor),
      receivedAmount: fromMinorUnits(receivedMinor),
      ...(counterPending && pendingMinor > 0 && { settlement: { pending: fromMinorUnits(pendingMinor), collected: 0, version: 1 },
        paymentStatus: receivedMinor > 0 ? 'partial' : 'pending' }),
      status: isInstant ? 'delivered' : 'accepted',
      note: String(note).trim().slice(0, 500),
      deliveredAt: isInstant ? soldAt : undefined,
      assignedTo: packer?._id,
      stockReservationState: isInstant ? 'consumed' : 'reserved',
    });
    if (isInstant) {
      recordOrderAction(createdOrder, req.user, 'counter_handover', `Counter sale handed over by ${req.user.name}`, { field: 'deliveredBy', at: soldAt });
    } else {
      createdOrder.set('fulfillment.packingAssignedTo', actorSnapshot(packer, soldAt));
      recordOrderAction(createdOrder, req.user, 'packing_assigned', packer ? `Packing assigned to ${packer.name}` : 'Packing pending; assignment needed', {
        field: 'packingAssignedBy', assignee: packer, at: soldAt,
      });
    }
    if (pendingMinor === 0) createdOrder.recordPayment(soldAt);
    snapshotRefundLines(createdOrder);
    await createdOrder.save({ session });
    const movementType = isInstant ? 'ORDER_SOLD' : 'ORDER_RESERVED';
    const transferred = counterBill && await transferBillReservation({ bill: counterBill, order: createdOrder,
      tenantId: req.tenantId, actorId: req.user._id, session, movementType });
    if (!transferred) await reserveOrderStock({ tenantId: req.tenantId, order: createdOrder,
      actorId: req.user._id, session, movementType });
    if (counterBill) {
      counterBill.udharCustomerId = udharCustomer?._id ?? null;
      counterBill.status = 'finalized';
      counterBill.active = false;
      counterBill.orderId = createdOrder._id;
      counterBill.finalizedAt = soldAt;
      counterBill.version += 1;
      await counterBill.save({ session });
      if (counterBill.previousBillIds?.length && counterBill.active === false) {
        const anotherActive = await CounterBill.exists({ tenantId: req.tenantId, actorId: req.user._id,
          counterId: counterBill.counterId, active: true }).session(session);
        if (!anotherActive) {
        for (const previousId of counterBill.previousBillIds) {
          const previous = await CounterBill.findOne({ _id: previousId, tenantId: req.tenantId,
            actorId: req.user._id, counterId: counterBill.counterId, status: { $in: ['open', 'held'] } }).session(session);
          if (!previous) continue;
          previous.status = 'open'; previous.active = true; previous.version += 1;
          await previous.save({ session });
          break;
        }
        }
      }
    }
    if (udharCustomer && pendingMinor > 0) {
      await recordUdharEntry({
        customer: udharCustomer,
        type: 'debit',
        amountMinor: pendingMinor,
        description: `POS bill ${createdOrder.orderNumber}`,
        referenceType: 'pos_order',
        referenceId: createdOrder._id,
        actor: req.user,
        session,
      });
    }
    if (createdOrder.saleType === 'parcha') {
      if (createdOrder.assignedTo) await notifyStaff(req.tenantId, createdOrder.assignedTo, 'order_assigned', 'POS order ready for packing',
        `Pack POS bill ${createdOrder.orderNumber}.`, { orderId: createdOrder._id, orderNumber: createdOrder.orderNumber, task: 'packing' }, session);
    }
    await logAudit({
      tenantId: req.tenantId,
      action: 'pos_bill_created',
      user: req.user,
      resource: { type: 'Order', id: createdOrder._id, label: createdOrder.orderNumber },
      description: `POS bill ${createdOrder.orderNumber} created`,
      req, session,
    });
    return Order.findById(createdOrder._id).session(session);
  });

  if (replayed) req.skipSavedDataChange = true;
  if (replayed) return sendSuccess(res, { order });
  if (order.saleType === 'parcha') {
    try { emitToWorkers(req.tenantId, 'order:updated', { orderId: order._id, status: order.status }); } catch {}
  }

  safeEmit(req.tenantId, 'order:new', {
    orderId: order._id, orderNumber: order.orderNumber, orderType: 'counter',
  });

  sendSuccess(res, { order }, 201);
});

export const getPOSUdharCustomer = asyncHandler(async (req, res) => {
  const { _id, name, phone } = await resolvePOSUdharCustomer({
    tenantId: req.tenantId, phone: req.query.phone,
  });
  sendSuccess(res, { customer: { _id, name, phone } });
});

export const getPOSUdharCustomers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 30, maxLimit: 100 });
  const filter = { tenantId: req.tenantId, isActive: true, phone: /^[6-9]\d{9}$/ };
  if (req.query.search?.trim()) {
    const pattern = new RegExp(escapeRegex(req.query.search.trim().slice(0, 80)), 'i');
    filter.$or = [{ name: pattern }, { phone: pattern }];
  }
  const [customers, total] = await Promise.all([
    UdharCustomer.find(filter).select('name phone balance').sort({ name: 1, _id: 1 }).skip(skip).limit(limit),
    UdharCustomer.countDocuments(filter),
  ]);
  sendPaginated(res, customers, total, page, limit);
});

export const getPOSOrders = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 30, maxLimit: 100 });
  const filter = { tenantId: req.tenantId, orderType: 'counter' };
  if (req.query.pendingCounter === 'true') filter['settlement.pending'] = { $gt: 0 };
  if (req.query.date) {
    filter.createdAt = accountingDateFilter(req.query.date, req.query.date, req.storeTimeZone);
  }
  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Order.countDocuments(filter),
  ]);
  sendPaginated(res, orders, total, page, limit);
});
