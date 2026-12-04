import Store from '../../models/Store.js';
import { hasCustomerStore } from '../../services/customerProfile.service.js';
import Order from '../../models/Order.js';
import { snapshotRefundLines } from '../../utils/refundAmounts.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { saveNewOrderNotifications, publishNotification } from '../../services/notification.service.js';
import { logAudit } from '../../services/audit.service.js';
import { calculateOrderQuote } from '../../services/checkout.service.js';
import { reserveOrderStock } from '../../services/stock.service.js';
import { submitOrder } from '../../services/orderSubmission.service.js';
import { customerOrderResponse, publicPaymentSettingsFor } from '../../utils/orderResponse.js';
import { PERMISSIONS } from '../../constants/permissions.js';
import { evaluateStoredPolicy } from '../../services/storePolicy.service.js';
import { findStore, safeEmitTenant, ONLINE_PAYMENT_METHODS } from './shared.js';

export const validateCoupon = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug, 'order');
  if (!store) return next(new AppError('Store not found.', 404));
  if (req.user && (req.user.role !== 'customer' || String(req.tenantId) !== String(store._id) ||
      !await hasCustomerStore(req.user, store._id))) {
    return next(new AppError('Coupon validation is not available for this account.', 403));
  }
  const {
    code, items, orderType = 'home_delivery', paymentMethod = 'cod', deliveryArea, customerPhone,
  } = req.body;
  if (!code) return next(new AppError('Coupon code required.', 400));
  const quote = await calculateOrderQuote({
    tenantId: store._id,
    store,
    items,
    orderType,
    paymentMethod,
    couponCode: code,
    customerId: req.user?._id,
    customerPhone: req.user?.phone || customerPhone,
    deliveryArea,
  });
  sendSuccess(res, {
    coupon: {
      _id: quote.coupon._id,
      code: quote.coupon.code,
      type: quote.coupon.type,
      value: quote.coupon.value,
      description: quote.coupon.description,
    },
    discount: quote.pricing.couponDiscount,
    pricing: quote.pricing,
  });
});

export const createOrder = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug, req.get('Idempotency-Key') ? 'service' : 'order');
  if (!store) return next(new AppError('Store not found.', 404));
  if (String(req.tenantId) !== String(store._id) || !await hasCustomerStore(req.user, store._id)) {
    return next(new AppError('This account cannot place orders at this store.', 403));
  }
  const { orderType, items, customerInfo = {}, couponCode, paymentMethod = 'cod', note, deliveryArea } = req.body;
  const safeCustomer = {
    name: String(req.user?.name || customerInfo.name || '').trim().slice(0, 80),
    phone: String(req.user?.phone || customerInfo.phone || '').trim(),
    email: String(req.user?.email || customerInfo.email || '').trim().slice(0, 254) || undefined,
    gstNumber: String(customerInfo.gstNumber || '').trim().slice(0, 20) || undefined,
    address: customerInfo.address ? {
      line1: String(customerInfo.address.line1 || '').trim().slice(0, 200),
      landmark: String(customerInfo.address.landmark || '').trim().slice(0, 120),
      city: String(customerInfo.address.city || '').trim().slice(0, 80),
      state: String(customerInfo.address.state || '').trim().slice(0, 80),
      pincode: String(customerInfo.address.pincode || '').trim().slice(0, 10),
    } : undefined,
  };
  let orderNotifications = [];
  const { order, replayed } = await submitOrder({
    req, tenantId: store._id, operation: 'storefront',
  }, async (session, { orderSubmission }) => {
    const currentStore = await Store.findById(store._id).session(session);
    const decision = await evaluateStoredPolicy(currentStore, { activity: 'order' });
    if (!decision.allowed) throw new AppError(decision.reason, decision.status);
    if (store.orderSettings?.isAcceptingOrders === false) {
      throw new AppError('This store is not currently accepting orders.', 409);
    }
    if (!safeCustomer.name || !/^[6-9]\d{9}$/.test(safeCustomer.phone)) {
      throw new AppError('A valid customer name and Indian mobile number are required.', 400);
    }
    if (['home_delivery', 'online'].includes(orderType) &&
        (!safeCustomer.address?.line1 || !safeCustomer.address?.city)) {
      throw new AppError('A complete delivery address is required.', 400);
    }

    const quote = await calculateOrderQuote({
      tenantId: store._id,
      store,
      items,
      orderType,
      paymentMethod,
      couponCode,
      customerId: req.user?._id,
      customerPhone: safeCustomer.phone,
      deliveryArea,
      claimCoupon: true,
      session,
    });
    const initialStatus = ONLINE_PAYMENT_METHODS.includes(paymentMethod) ? 'payment_pending' : 'pending';
    const persistedItems = quote.orderItems.map(({ totalMinor, stockBefore, categoryId, ...item }) => item);
    const createdOrder = new Order({
      tenantId: store._id,
      customerId: req.user?._id,
      orderSubmission,
      orderType,
      deliveryArea: quote.deliveryArea,
      items: persistedItems,
      customerInfo: safeCustomer,
      pricing: quote.pricing,
      couponId: quote.coupon?._id,
      couponCode: quote.coupon?.code,
      paymentMethod,
      note: String(note || '').trim().slice(0, 500) || undefined,
      status: initialStatus,
      paymentStatus: 'pending',
      stockReservationState: 'reserved',
    });
    snapshotRefundLines(createdOrder);
    await createdOrder.save({ session });
    await reserveOrderStock({
      tenantId: store._id,
      order: createdOrder,
      actorId: req.user?._id || store.ownerId,
      session,
    });
    await logAudit({
      tenantId: store._id,
      action: 'order_created',
      user: req.user,
      resource: { type: 'Order', id: createdOrder._id, label: createdOrder.orderNumber },
      description: `Order ${createdOrder.orderNumber} created`,
      req, session,
    });
    orderNotifications = await saveNewOrderNotifications(createdOrder, session);
    return createdOrder;
  });

  req.skipSavedDataChange = replayed;

  if (!replayed) {
    safeEmitTenant(store._id, PERMISSIONS.ORDERS_VIEW, 'order:new', {
      orderId: order._id,
      orderNumber: order.orderNumber,
      status: order.status,
    });
    orderNotifications.forEach(publishNotification);

  }

  sendSuccess(res, {
    order: customerOrderResponse(order),
    paymentInfo: ONLINE_PAYMENT_METHODS.includes(paymentMethod)
      ? publicPaymentSettingsFor(store, paymentMethod)
      : null,
  }, replayed ? 200 : 201);
});
