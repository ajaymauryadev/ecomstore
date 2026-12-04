import Order from '../../models/Order.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { notifyAdmin, notifyCustomer, notifyStaff } from '../../services/notification.service.js';
import { logAudit } from '../../services/audit.service.js';
import { runInTransaction } from '../../utils/transaction.js';
import { prepareCustomer, paymentSummary, billPaymentsPage } from '../../services/udharAllocation.service.js';
import { customerOrderResponse } from '../../utils/orderResponse.js';
import { canTransitionOrder } from '../../constants/orderStatus.js';
import { parsePagination } from '../../utils/query.js';
import { resolvePaymentProofPath, UPLOADS_ROOT } from '../../middleware/upload.js';
import { deleteStoredImage, downloadRemoteAsset, remoteAsset } from '../../services/imageStorage.service.js';
import { PERMISSIONS } from '../../constants/permissions.js';
import { findStore, safeEmitTenant, safeEmitUser, refreshWorkers } from './shared.js';

export const submitPaymentProof = asyncHandler(async (req, res, next) => {
  const store = await findStore(req.params.slug, 'service');
  if (!store) return next(new AppError('Store not found.', 404));
  const order = await Order.findOne({ _id: req.order._id, tenantId: store._id })
    .select('+paymentProof.screenshotFile');
  if (!order) return next(new AppError('Order not found.', 404));
  if (!['payment_pending', 'payment_submitted'].includes(order.status)) {
    return next(new AppError('Payment proof can only be submitted for orders awaiting payment.', 409));
  }

  const screenshotFile = req.file?.storagePath || null;
  const utrNumber = String(req.body.utrNumber || order.paymentProof?.utrNumber || '').trim().slice(0, 100);
  const notes = String(req.body.notes || order.paymentProof?.notes || '').trim().slice(0, 500);
  if (!screenshotFile && !utrNumber) {
    return next(new AppError('Upload a payment image or provide a payment reference number.', 400));
  }

  const paymentProof = {
    screenshotFile: screenshotFile || order.paymentProof?.screenshotFile,
    utrNumber: utrNumber || undefined,
    notes: notes || undefined,
    submittedAt: new Date(),
  };
  const previous = await runInTransaction(async (session) => {
    const previous = await Order.findOneAndUpdate(
      {
        _id: order._id,
        tenantId: store._id,
        status: { $in: ['payment_pending', 'payment_submitted'] },
      },
      {
        $set: { paymentProof, status: 'payment_submitted', paymentStatus: 'submitted' },
        $push: { timeline: {
          status: 'payment_submitted',
          message: 'Payment proof submitted by customer',
          timestamp: new Date(),
        } },
      },
      { new: false, runValidators: true, session }
    ).select('+paymentProof.screenshotFile');
    if (!previous) throw new AppError('Payment proof can no longer be submitted for this order.', 409);
    await notifyAdmin(store._id, 'payment_submitted', 'Payment Proof Submitted',
    `Payment proof received for Order #${order.orderNumber}`,
    { orderId: order._id, orderNumber: order.orderNumber }, session);
    return previous;
  }, { req, tenantId: store._id });
  if (screenshotFile) {
    req.retainUploadedFiles?.();
    const overwrittenFile = previous.paymentProof?.screenshotFile;
    if (overwrittenFile && overwrittenFile !== screenshotFile) {
      void deleteStoredImage('private/payment-proofs/' + overwrittenFile, UPLOADS_ROOT).catch(() => {});
    }
  }
  const updatedOrder = await Order.findOne({ _id: order._id, tenantId: store._id });

  safeEmitTenant(store._id, PERMISSIONS.ORDERS_PAYMENT_VERIFY, 'order:payment_submitted', {
    orderId: order._id,
    orderNumber: order.orderNumber,
  });

  sendSuccess(res, { order: customerOrderResponse(updatedOrder) });
});

const sendPaymentProof = async (res, storagePath) => {
  const filePath = resolvePaymentProofPath(storagePath);
  const asset = await remoteAsset('private/payment-proofs/' + storagePath);
  res.set('Cache-Control', 'private, no-store');
  if (asset) {
    if (!asset.isPrivate) throw new AppError('Payment proof storage visibility is invalid.', 500);
    return res.type('image/webp').send(await downloadRemoteAsset(asset));
  }
  return res.type('image/webp').sendFile(filePath);
};

export const getCustomerPaymentProofFile = asyncHandler(async (req, res, next) => {
  const order = await Order.findOne({ _id: req.order._id, tenantId: req.tenantId })
    .select('+paymentProof.screenshotFile');
  if (!order?.paymentProof?.screenshotFile) return next(new AppError('Payment proof image not found.', 404));
  await sendPaymentProof(res, order.paymentProof.screenshotFile);
});

export const getAdminPaymentProofFile = asyncHandler(async (req, res, next) => {
  const order = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId })
    .select('+paymentProof.screenshotFile');
  if (!order?.paymentProof?.screenshotFile) return next(new AppError('Payment proof image not found.', 404));
  await sendPaymentProof(res, order.paymentProof.screenshotFile);
});

export const getAdminOrderPayments = asyncHandler(async (req, res) => {
  let order = await Order.findOne({ _id: req.params.orderId, tenantId: req.tenantId }).lean();
  if (!order) throw new AppError('Order not found.', 404);
  if (order.udharCustomerId && order.settlement?.version !== 1) {
    await prepareCustomer(req.tenantId, order.udharCustomerId);
    order = await Order.findOne({ _id: order._id, tenantId: req.tenantId }).lean();
  }
  const result = await billPaymentsPage(req.tenantId, order.udharCustomerId || null, order, req.query);
  sendSuccess(res, { ...result, summary: paymentSummary(order) });
});

export const getPaymentQueue = asyncHandler(async (req, res, _next) => {
  const { page, limit, skip } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
  const filter = {
    tenantId: req.tenantId,
    status: 'payment_submitted',
  };

  const [orders, total] = await Promise.all([
    Order.find(filter)
      .select('orderNumber customerInfo.name customerInfo.phone items.name items.quantity pricing paymentMethod paymentStatus paymentProof.utrNumber paymentProof.notes paymentProof.submittedAt updatedAt +paymentProof.screenshotFile')
      .sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
    Order.countDocuments(filter),
  ]);

  const safeOrders = orders.map((order) => ({
    ...order,
    paymentProof: order.paymentProof ? {
      utrNumber: order.paymentProof.utrNumber,
      notes: order.paymentProof.notes,
      submittedAt: order.paymentProof.submittedAt,
      hasScreenshot: Boolean(order.paymentProof.screenshotFile),
    } : undefined,
  }));
  sendPaginated(res, safeOrders, total, page, limit);
});

export const verifyPayment = asyncHandler(async (req, res, next) => {
  const { action, reason } = req.body;
  if (!['approve', 'reject'].includes(action)) {
    return next(new AppError('Action must be approve or reject.', 400));
  }

  const cleanReason = String(reason || '').trim().slice(0, 500);
  if (action === 'reject' && !cleanReason) {
    return next(new AppError('A rejection reason is required.', 400));
  }
  const order = await runInTransaction(async (session) => {
    const current = await Order.findOne({
      _id: req.params.orderId, tenantId: req.tenantId,
    }).session(session);
    if (!current) throw new AppError('Order not found.', 404);
    const targetStatus = action === 'approve' ? 'payment_verified' : 'payment_pending';
    if (current.status === targetStatus) return current;
    if (!canTransitionOrder(current.status, targetStatus)) {
      throw new AppError(`Payment cannot be ${action === 'approve' ? 'approved' : 'rejected'} from ${current.status}.`, 409);
    }
    if (!current.paymentProof) current.paymentProof = {};
    if (action === 'approve') {
      current.status = 'payment_verified';
      current.paymentProof.verifiedAt = new Date();
      current.recordPayment(current.paymentProof.verifiedAt);
      current.paymentProof.verifiedBy = req.user._id;
      current.paymentProof.rejectedReason = undefined;
      current.timeline.push({
        status: 'payment_verified', message: 'Payment verified by store', timestamp: new Date(),
      });
    } else {
      current.status = 'payment_pending';
      current.paymentStatus = 'failed';
      current.paymentProof.rejectedReason = cleanReason;
      current.timeline.push({
        status: 'payment_pending', message: `Payment rejected: ${cleanReason}`, timestamp: new Date(),
      });
    }
    await current.save({ session });
    if (current.customerId) {
      const approved = action === 'approve';
      await notifyCustomer(
        req.tenantId,
        current.customerId,
        approved ? 'payment_verified' : 'payment_rejected',
        approved ? 'Payment Verified' : 'Payment Not Accepted',
        approved ? `Your payment for Order #${current.orderNumber} has been verified` : cleanReason,
        { orderId: current._id, orderNumber: current.orderNumber }, session
      );
    }
    if (action === 'approve' && current.assignedTo) await notifyStaff(req.tenantId, current.assignedTo, 'payment_verified', 'Order ready for packing',
      `Payment for Order #${current.orderNumber} is verified. You can start packing.`, { orderId: current._id, orderNumber: current.orderNumber }, session);
    if (action === 'approve') {
      await logAudit({ tenantId: req.tenantId, action: 'payment_verified', user: req.user, resource: { type: 'Order', id: current._id, label: current.orderNumber }, description: `Payment approved for Order ${current.orderNumber}`, req, session });
    }
    return current;
  }, { req });
  if (order.customerId) {
    const approved = action === 'approve';
    safeEmitUser(order.customerId, approved ? 'order:payment_verified' : 'order:payment_rejected', {
      orderId: order._id,
      orderNumber: order.orderNumber,
      ...(approved ? { status: 'verified' } : { reason: cleanReason }),
    }, req.tenantId);

  }

  refreshWorkers(order);

  sendSuccess(res, { order });
});
