import Order from '../../models/Order.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { notifyAdmin } from '../../services/notification.service.js';
import { restoreOrderStock } from '../../services/stock.service.js';
import { runInTransaction } from '../../utils/transaction.js';
import { prepareCustomer, paymentSummary } from '../../services/udharAllocation.service.js';
import { cursorFilter, cursorMeta } from '../../utils/cursor.js';
import { customerOrderResponse, publicPaymentSettingsFor, stripOrderItemCosts } from '../../utils/orderResponse.js';
import { canTransitionOrder } from '../../constants/orderStatus.js';
import { parsePagination } from '../../utils/query.js';
import { escapeRegex } from '../../utils/query.js';
import { hasPermission, PERMISSIONS } from '../../constants/permissions.js';
import { findStore, safeEmitTenant, ONLINE_PAYMENT_METHODS } from './shared.js';

export const getOrders = asyncHandler(async (req, res, next) => {
  const store = req.store ?? await findStore(req.params.slug);
  if (!store) return next(new AppError('Store not found.', 404));

  if (!req.user) return next(new AppError('Authentication required to view orders.', 401));
  const filter = { tenantId: store._id, customerId: req.user._id };

  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 15, maxLimit: 50 });

  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit)
      .select('orderNumber orderType items pricing couponCode status paymentStatus paymentMethod timeline createdAt updatedAt deliveredAt')
      .lean(),
    Order.countDocuments(filter),
  ]);

  sendPaginated(res, orders.map(stripOrderItemCosts), total, page, limit);
});

export const getOrder = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug, 'service');
  if (!store) return next(new AppError('Store not found.', 404));
  const order = req.order;
  const paymentInfo = ONLINE_PAYMENT_METHODS.includes(order.paymentMethod) &&
    ['payment_pending', 'payment_submitted'].includes(order.status)
    ? publicPaymentSettingsFor(store, order.paymentMethod)
    : null;
  sendSuccess(res, { order: customerOrderResponse(order), paymentInfo });
});

export const cancelOrder = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug, 'service');
  if (!store) return next(new AppError('Store not found.', 404));
  const order = await runInTransaction(async (session) => {
    const current = await Order.findOne({ _id: req.order._id, tenantId: store._id }).session(session);
    if (!current) throw new AppError('Order not found.', 404);
    if (current.status === 'cancelled') return current;
    if (!canTransitionOrder(current.status, 'cancelled')) {
      throw new AppError(`Cannot cancel order in ${current.status} status.`, 409);
    }
    current.status = 'cancelled';
    current.cancelReason = String(req.body.reason || 'Cancelled by customer').trim().slice(0, 300);
    current.cancelledBy = 'customer';
    current.timeline.push({ status: 'cancelled', message: 'Order cancelled by customer', timestamp: new Date() });
    await current.save({ session });
    await restoreOrderStock({
      order: current,
      tenantId: store._id,
      actorId: req.user?._id || store.ownerId,
      session,
      note: `Customer cancellation for ${current.orderNumber}`,
    });
    await notifyAdmin(store._id, 'order_cancelled', 'Order Cancelled by Customer',
    `Order #${current.orderNumber} was cancelled`, { orderId: current._id, orderNumber: current.orderNumber }, session);
    return current;
  }, { req, tenantId: store._id });

  safeEmitTenant(store._id, PERMISSIONS.ORDERS_VIEW, 'order:cancelled', {
    orderId: order._id,
    orderNumber: order.orderNumber,
    cancelledBy: 'customer',
  });

  sendSuccess(res, { order: customerOrderResponse(order) });
});

export const getAdminOrders = asyncHandler(async (req, res, _next) => {
  const { status, paymentStatus, orderType, search } = req.query;
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 5, maxLimit: 100 });
  const filter = { tenantId: req.tenantId };

  if (status) {
    // Support comma-separated statuses
    const statuses = status.split(',').map((s) => s.trim()).filter(Boolean);
    filter.status = statuses.length === 1 ? statuses[0] : { $in: statuses };
  }
  if (paymentStatus) filter.paymentStatus = paymentStatus;
  if (orderType) filter.orderType = orderType;
  if (search) {
    const safeSearch = new RegExp(escapeRegex(String(search).trim().slice(0, 80)), 'i');
    filter.$or = [
      { orderNumber: safeSearch },
      { 'customerInfo.name': safeSearch },
      { 'customerInfo.phone': safeSearch },
    ];
  }

  const after = cursorFilter(req.query.cursor, ['createdAt', '_id']);
  const [orders, total] = await Promise.all([
    Order.find(after ? { $and: [filter, after] } : filter)
      .select('orderNumber orderType saleType deliveryArea items customerInfo.name customerInfo.phone pricing couponCode status paymentStatus paymentMethod udharCustomerId settlement checkoutPayments receivedAmount udharAmount paidAt timeline assignedTo deliveryAssignedTo fulfillment createdAt updatedAt deliveredAt')
      .sort({ createdAt: -1, _id: -1 })
      .skip(after ? 0 : skip)
      .limit(limit + 1)
      .populate('assignedTo', 'name phone role')
      .populate('deliveryAssignedTo', 'name phone role')
      .lean(),
    Order.countDocuments(filter),
  ]);

  const result = cursorMeta(orders, limit, ['createdAt', '_id']);
  for (const row of result.data) {
    if (row.udharCustomerId && row.settlement?.version !== 1) {
      await prepareCustomer(req.tenantId, row.udharCustomerId);
      const current = await Order.findOne({ _id: row._id, tenantId: req.tenantId }).select('settlement paymentStatus paidAt').lean();
      Object.assign(row, current && { settlement: current.settlement, paymentStatus: current.paymentStatus, paidAt: current.paidAt });
    }
    row.paymentSummary = paymentSummary(row);
  }
  sendPaginated(res, result.data.map(stripOrderItemCosts), total, page, limit, result.meta);
});

export const getAdminOrder = asyncHandler(async (req, res, next) => {
  const linkedAccount = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId }).select('udharCustomerId settlement.version').lean();
  if (linkedAccount?.udharCustomerId && linkedAccount.settlement?.version !== 1) await prepareCustomer(req.tenantId, linkedAccount.udharCustomerId);
  const mayVerifyPayment = hasPermission(req.user, PERMISSIONS.ORDERS_PAYMENT_VERIFY);
  let query = Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId })
    .populate('assignedTo', 'name phone role')
    .populate('deliveryAssignedTo', 'name phone role');
  query = mayVerifyPayment ? query.select('+paymentProof.screenshotFile') : query.select('-paymentProof');
  const order = await query.lean();
  if (!order) return next(new AppError('Order not found.', 404));
  if (mayVerifyPayment && order.paymentProof) {
    order.paymentProof.hasScreenshot = Boolean(order.paymentProof.screenshotFile);
    delete order.paymentProof.screenshotFile;
  }
  sendSuccess(res, { order: { ...order, paymentSummary: paymentSummary(order) } });
});
