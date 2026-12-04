import Store from '../../models/Store.js';
import User from '../../models/User.js';
import Order from '../../models/Order.js';
import PackingSession from '../../models/PackingSession.js';
import Return, { ACTIVE_RETURN_STATUSES } from '../../models/Return.js';
import { fulfilledDiscountMinor, snapshotRefundLines } from '../../utils/refundAmounts.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { notifyStaff } from '../../services/notification.service.js';
import { consumeOrderReservation, restoreOrderStock, restoreUnfulfilledStock } from '../../services/stock.service.js';
import { runInTransaction } from '../../utils/transaction.js';
import { adjustPOSUdharBalance } from '../../services/udharLedger.service.js';
import { canTransitionOrder } from '../../constants/orderStatus.js';
import { fromMinorUnits, percentOf, toMinorUnits } from '../../utils/money.js';
import { hasPermission, PERMISSIONS } from '../../constants/permissions.js';
import StaffActivityLog from '../../models/StaffActivityLog.js';
import { actorSnapshot, recordOrderAction } from '../../utils/orderAttribution.js';
import { safeEmitUser, refreshWorkers } from './shared.js';

export const updateOrderStatus = asyncHandler(async (req, res, next) => {
  const { status, message } = req.body;
  const allowedTargets = new Set(['accepted', 'packing', 'packed', 'ready_for_pickup', 'out_for_delivery', 'delivered']);
  if (!allowedTargets.has(status)) return next(new AppError('Invalid administrative status target.', 400));

  const order = await runInTransaction(async (session) => {
    const current = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId }).session(session);
    if (!current) throw new AppError('Order not found.', 404);
    if (current.status === status) return current;
    if (!canTransitionOrder(current.status, status)) {
      throw new AppError(`Order cannot transition from ${current.status} to ${status}.`, 409);
    }
    current.status = status;
    const fulfillmentField = { packing: 'packingStartedBy', packed: 'packingCompletedBy', out_for_delivery: 'dispatchedBy', delivered: 'deliveredBy' }[status];
    recordOrderAction(current, req.user, 'status_updated', String(message || `Status updated to ${status}`).trim().slice(0, 300), { field: fulfillmentField });
    if (status === 'delivered') {
      current.deliveredAt = new Date();
      if (['cod', 'cash_on_pickup', 'counter'].includes(current.paymentMethod)) {
        current.recordPayment(current.deliveredAt);
      }
      if (current.stockReservationState === 'reserved') await consumeOrderReservation({ order: current, session });
      else await current.save({ session });
    } else {
      if (status === 'packing') current.preparedAt = new Date();
      await current.save({ session });
    }
    await StaffActivityLog.create([{
      tenantId: req.tenantId, staffId: req.user._id, staffName: req.user.name, staffRole: req.user.role,
      action: 'status_updated', orderId: current._id, orderNumber: current.orderNumber,
      metadata: { status },
    }], { session });
    if (status === 'accepted' && current.assignedTo) await notifyStaff(req.tenantId, current.assignedTo, 'order_accepted', 'Order ready for packing',
    `Order #${current.orderNumber} is accepted. You can start packing.`, { orderId: current._id, orderNumber: current.orderNumber }, session);
    return current;
  }, { req });

  if (order.customerId) {
    safeEmitUser(order.customerId, 'order:status_updated', {
      orderId: order._id,
      orderNumber: order.orderNumber,
      status,
      message: message || `Your order is now ${status}`,
    }, req.tenantId);
  }
  refreshWorkers(order);

  sendSuccess(res, { order });
});

export const adminCancelOrder = asyncHandler(async (req, res, _next) => {
  const reason = String(req.body.reason || 'Cancelled by store').trim().slice(0, 300);
  const order = await runInTransaction(async (session) => {
    const current = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId }).session(session);
    if (!current) throw new AppError('Order not found.', 404);
    if (current.status === 'cancelled') return current;
    if (!canTransitionOrder(current.status, 'cancelled')) {
      throw new AppError(`Cannot cancel order in ${current.status} status.`, 409);
    }
    current.status = 'cancelled';
    current.cancelReason = reason;
    current.cancelledBy = 'store';
    recordOrderAction(current, req.user, 'order_cancelled', reason);
    await current.save({ session });
    await restoreOrderStock({
      order: current,
      tenantId: req.tenantId,
      actorId: req.user._id,
      session,
      note: `Store cancellation for ${current.orderNumber}`,
    });
    if (current.udharCustomerId) {
      await adjustPOSUdharBalance({
        order: current,
        amountChangeMinor: -toMinorUnits(current.pricing.grandTotal, 'bill total'),
        actor: req.user,
        description: `Cancelled POS bill ${current.orderNumber}`,
        session,
      });
    }
    return current;
  }, { req });
  if (order.customerId) safeEmitUser(order.customerId, 'order:cancelled', {
    orderId: order._id, orderNumber: order.orderNumber, reason,
  }, req.tenantId);
  refreshWorkers(order);
  sendSuccess(res, { order });
});

export const rejectOrder = asyncHandler(async (req, res, _next) => {
  const reason = String(req.body.reason || 'Rejected by store').trim().slice(0, 300);
  const order = await runInTransaction(async (session) => {
    const current = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId }).session(session);
    if (!current) throw new AppError('Order not found.', 404);
    if (current.status === 'rejected') return current;
    if (!canTransitionOrder(current.status, 'rejected')) {
      throw new AppError(`Cannot reject order in ${current.status} status.`, 409);
    }
    current.status = 'rejected';
    current.cancelReason = reason;
    current.cancelledBy = 'store';
    current.timeline.push({ status: 'rejected', message: reason, timestamp: new Date() });
    await current.save({ session });
    await restoreOrderStock({
      order: current,
      tenantId: req.tenantId,
      actorId: req.user._id,
      session,
      note: `Order rejection for ${current.orderNumber}`,
    });
    if (current.udharCustomerId) {
      await adjustPOSUdharBalance({
        order: current,
        amountChangeMinor: -toMinorUnits(current.pricing.grandTotal, 'bill total'),
        actor: req.user,
        description: `Rejected POS bill ${current.orderNumber}`,
        session,
      });
    }
    return current;
  }, { req });
  if (order.customerId) safeEmitUser(order.customerId, 'order:rejected', {
    orderId: order._id, orderNumber: order.orderNumber, reason,
  }, req.tenantId);
  refreshWorkers(order);
  sendSuccess(res, { order });
});

export const partialFulfillOrder = asyncHandler(async (req, res, next) => {
  const { fulfilledItems, reason } = req.body;
  if (!Array.isArray(fulfilledItems) || fulfilledItems.length === 0) {
    return next(new AppError('fulfilledItems is required.', 400));
  }
  const fulfilledQuantities = new Map();
  for (const item of fulfilledItems) {
    const key = String(item.variantId || '');
    if (!key || fulfilledQuantities.has(key)) return next(new AppError('Fulfilled variant entries must be unique.', 400));
    fulfilledQuantities.set(key, Number(item.fulfilledQty));
  }

  const order = await runInTransaction(async (session) => {
    const current = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId }).session(session);
    if (!current) throw new AppError('Order not found.', 404);
    if (current.status !== 'partially_fulfilled' && !canTransitionOrder(current.status, 'partially_fulfilled')) {
      throw new AppError(`Order cannot be partially fulfilled from ${current.status}.`, 409);
    }
    if (current.status === 'partially_fulfilled' && await Return.exists({
      tenantId: req.tenantId, orderId: current._id, status: { $in: ACTIVE_RETURN_STATUSES },
    }).session(session)) {
      throw new AppError('An order with active returns cannot be repriced.', 409);
    }
    await restoreUnfulfilledStock({
      order: current,
      fulfilledQuantities,
      tenantId: req.tenantId,
      actorId: req.user._id,
      session,
      note: `Partial fulfillment for ${current.orderNumber}`,
    });
    const subtotalMinor = current.items.reduce((sum, item) => {
      const quantity = item.fulfilledQty == null ? item.quantity : item.fulfilledQty;
      return sum + toMinorUnits(item.price, 'order item price') * quantity;
    }, 0);
    const discountMinor = fulfilledDiscountMinor(current);
    const store = await Store.findById(req.tenantId).select('taxSettings').session(session);
    const taxPercent = store?.taxSettings?.enableGST
    ? Number(store.taxSettings.cgstPercent || 0) + Number(store.taxSettings.sgstPercent || 0)
    : 0;
    const taxMinor = percentOf(subtotalMinor - discountMinor, taxPercent, 'tax percentage');
    const deliveryMinor = toMinorUnits(current.pricing.deliveryCharge || 0, 'delivery charge');
    const nextTotalMinor = subtotalMinor - discountMinor + taxMinor + deliveryMinor;
    if (current.udharCustomerId) {
      await adjustPOSUdharBalance({
        order: current,
        amountChangeMinor: nextTotalMinor - toMinorUnits(current.pricing.grandTotal, 'bill total'),
        actor: req.user,
        description: `Partial fulfillment for POS bill ${current.orderNumber}`,
        session,
      });
    }
    current.pricing.subtotal = fromMinorUnits(subtotalMinor);
    current.pricing.couponDiscount = fromMinorUnits(discountMinor);
    current.pricing.tax = fromMinorUnits(taxMinor);
    current.pricing.grandTotal = fromMinorUnits(nextTotalMinor);
    snapshotRefundLines(current);
    if (current.status !== 'partially_fulfilled') {
      current.status = 'partially_fulfilled';
      current.timeline.push({
        status: 'partially_fulfilled',
        message: String(reason || 'Order partially fulfilled').trim().slice(0, 300),
        timestamp: new Date(),
      });
    }
    await current.save({ session });
    return current;
  }, { req });
  if (order.customerId) safeEmitUser(order.customerId, 'order:status_updated', {
    orderId: order._id, orderNumber: order.orderNumber, status: order.status,
  }, req.tenantId);
  refreshWorkers(order);
  sendSuccess(res, { order });
});

const assignOrderWork = async (req, kind, targetId) => runInTransaction(async (session) => {
  const packing = kind === 'packing';
  const field = packing ? 'assignedTo' : 'deliveryAssignedTo';
  const order = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId }).session(session);
  if (!order) throw new AppError('Order not found.', 404);
  if (!packing && !['home_delivery', 'online'].includes(order.orderType)) throw new AppError('Only delivery orders can be assigned to delivery staff.', 409);
  const closed = packing ? ['delivered', 'cancelled', 'rejected', 'ready_for_pickup', 'out_for_delivery'] : ['delivered', 'cancelled', 'rejected'];
  if (closed.includes(order.status)) throw new AppError('This order can no longer be assigned.', 409);
  const previous = order[field]?.toString();
  const changed = (previous || '') !== (targetId?.toString() || '');
  if (!changed) return { order, previous, changed, target: null };
  if (packing && await PackingSession.exists({ tenantId: req.tenantId, orderId: order._id }).session(session)) {
    throw new AppError('Packing has already started. The current packer must finish this session before the assignment can change.', 409);
  }
  let target = null;
  if (targetId) {
    target = await User.findOne({ _id: targetId, tenantId: req.tenantId,
      role: { $in: ['store_owner', 'staff', 'packer', 'delivery'] }, isActive: true }).session(session);
    if (!target) throw new AppError('Staff member not found.', 404);
    if (!hasPermission(target, packing ? PERMISSIONS.PACKING_PERFORM : PERMISSIONS.DELIVERY_UPDATE)) {
      throw new AppError(`This person does not have ${kind} permission.`, 403);
    }
  }
  const previousAssignee = order.get(`fulfillment.${kind}AssignedTo`) || (previous
  ? actorSnapshot(await User.findOne({ _id: previous, tenantId: req.tenantId }).select('name role').session(session)) : null);
  const at = new Date();
  order[field] = target?._id || null;
  order.set(`fulfillment.${kind}AssignedTo`, actorSnapshot(target, at));
  recordOrderAction(order, req.user, `${kind}_assigned`, target
    ? `${packing ? 'Packing' : 'Delivery'} assigned to ${target.name} by ${req.user.name}`
    : `${packing ? 'Packing' : 'Delivery'} assignment removed by ${req.user.name}`,
  { field: `${kind}AssignedBy`, assignee: target, previousAssignee, at });
  await order.save({ session });
  await StaffActivityLog.create([{
    tenantId: req.tenantId, staffId: req.user._id, staffName: req.user.name, staffRole: req.user.role,
    action: 'order_assigned', orderId: order._id, orderNumber: order.orderNumber,
    metadata: { task: kind, assignee: actorSnapshot(target, at), previousAssignee },
  }], { session });
  if (target) {
    await notifyStaff(req.tenantId, target._id, 'order_assigned', `${kind === 'packing' ? 'Packing' : 'Delivery'} order assigned`,
      `Order #${order.orderNumber} assigned to you by ${req.user.name}.`,
      { orderId: order._id, orderNumber: order.orderNumber, task: kind }, session);
  }
  return { order, previous, changed, target };
}, { req });

const assignmentResponse = async (req, res, kind, targetId) => {
  const { order, previous, changed, target } = await assignOrderWork(req, kind, targetId);
  const event = kind === 'packing' ? 'order' : 'delivery';
  if (changed && target) {
    safeEmitUser(target._id, `${event}:assigned`, { orderId: order._id, orderNumber: order.orderNumber }, req.tenantId);

  }
  if (changed && previous) safeEmitUser(previous, `${event}:unassigned`, { orderId: order._id }, req.tenantId);
  refreshWorkers(order);
  sendSuccess(res, { order });
};

export const assignStaff = asyncHandler(async (req, res) => assignmentResponse(req, res, 'packing', req.body.staffId));
export const assignDelivery = asyncHandler(async (req, res) => assignmentResponse(req, res, 'delivery', req.body.deliveryId));
