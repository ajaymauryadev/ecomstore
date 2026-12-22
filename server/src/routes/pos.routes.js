import { Router } from 'express';
import { body, query } from 'express-validator';
import { createPOSOrder, getPOSOrders, getPOSUdharCustomer, getPOSUdharCustomers } from '../controllers/pos.controller.js';
import { listCounterBills, getCounterBill, createCounterBill, changeCounterBill, commandCounterBill, settleCounterBill } from '../controllers/counterBill.controller.js';
import { protect } from '../middleware/auth.js';
import { tenantIsolation } from '../middleware/tenantIsolation.js';
import { requirePermission, requireRole, requireAnyPermission } from '../middleware/roleCheck.js';
import { PERMISSIONS } from '../constants/permissions.js';
import { posLimiter, accountReadLimiter, voiceLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';
import multer from 'multer';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import VoiceRequest from '../models/VoiceRequest.js';
import { speechQuota, transcribeVoice } from '../services/voice.service.js';
import { speechConfig } from '../services/voiceSession.service.js';
import { dispatchRetailCommand } from '../services/retailCommand.service.js';
import { resolveShopCommand } from '../services/shopAssistant.service.js';
import { assistantStatus, planAssistantCommand } from '../services/assistant.service.js';
import Store from '../models/Store.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

const trimText = (value) => typeof value === 'string' ? value.trim() : value;

const router = Router();
const staffRoles = requireRole('store_owner', 'staff', 'packer', 'delivery');

router.use(protect, tenantIsolation);
router.post('/shop-assistant/resolve', staffRoles,
  requireAnyPermission(PERMISSIONS.ACCOUNTING_VIEW, PERMISSIONS.PRODUCTS_VIEW, PERMISSIONS.PURCHASES_VIEW,
    PERMISSIONS.POS_ACCESS, PERMISSIONS.ORDERS_VIEW),
  posLimiter, asyncHandler(async (req, res) => sendSuccess(res, await resolveShopCommand(req))));
router.get('/bills', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), listCounterBills);
router.post('/bills', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter, createCounterBill);
router.get('/bills/:id', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), getCounterBill);
router.patch('/bills/:id', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter, changeCounterBill);
router.post('/bills/:id/commands', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter, commandCounterBill);
router.post('/bills/:id/settlements', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter, settleCounterBill);
router.post('/commands/text', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter,
  asyncHandler(async (req, res) => sendSuccess(res, await dispatchRetailCommand(req))));
router.post('/assistant/plan', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter,
  asyncHandler(async (req, res) => sendSuccess(res, await planAssistantCommand(req))));
router.get('/assistant/status', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS),
  asyncHandler(async (req, res) => sendSuccess(res, await assistantStatus(req))));
router.patch('/assistant/settings', requireRole('store_owner'), requirePermission(PERMISSIONS.SETTINGS_MANAGE), posLimiter,
  asyncHandler(async (req, res) => {
    const input = req.body;
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some((key) => !['enabled', 'allowPaid', 'paidLifetimeMicroUsd', 'paidDailyMicroUsd', 'paidMonthlyMicroUsd'].includes(key)) ||
        ['enabled', 'allowPaid'].some((key) => input[key] !== undefined && typeof input[key] !== 'boolean') ||
        ['paidLifetimeMicroUsd', 'paidDailyMicroUsd', 'paidMonthlyMicroUsd'].some((key) => input[key] !== undefined &&
          (!Number.isSafeInteger(input[key]) || input[key] < 0 || input[key] > 1000000)))
      throw new AppError('Invalid assistant settings.', 400);
    const store = await Store.findById(req.tenantId);
    if (!store) throw new AppError('Store not found.', 404);
    for (const [key, value] of Object.entries(input)) store.assistantSettings[key] = value;
    await store.save();
    sendSuccess(res, await assistantStatus(req));
  }));

const voiceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2_000_000, files: 1, fields: 2 } }).single('audio');
router.get('/voice/status', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS),
  asyncHandler(async (req, res) => {
    const config = speechConfig();
    const limit = config.ready && !config.browserOnly && await speechQuota(req.tenantId);
    return sendSuccess(res, limit ? { ...config, ready: false, reason: limit.message,
      code: limit.code, resetAt: limit.resetAt } : config);
  }));
router.post('/voice/transcribe', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter, voiceLimiter, (req, res) => {
  voiceUpload(req, res, async (uploadError) => {
    if (uploadError) return res.status(400).json({ message: 'Audio must be at most 2 MB.' });
    try {
      const requestId = req.body.requestId;
      if (!/^[a-f0-9-]{36}$/i.test(requestId || '')) return res.status(400).json({ message: 'Invalid request ID.' });
      if (!req.file?.buffer) return res.status(400).json({ message: 'Audio is required.' });
      const audioHash = createHash('sha256').update(req.file.buffer).update(String(req.body.durationSeconds)).digest('hex');
      const _id = new mongoose.Types.ObjectId(createHash('sha256').update(`${req.tenantId}:${requestId}`).digest('hex').slice(0, 24));
      let record;
      try {
        record = await VoiceRequest.create({ _id, tenantId: req.tenantId, actorId: req.user._id, requestId, audioHash });
      } catch (error) {
        if (error.code !== 11000) throw error;
        record = await VoiceRequest.findById(_id);
        if (!record || String(record.actorId) !== String(req.user._id) || record.audioHash !== audioHash)
          return res.status(409).json({ message: 'Speech request ID was reused with different audio or actor.' });
        if (record.status === 'succeeded') return sendSuccess(res, { text: record.text, estimatedCostUsd: null, actualCostUsd: null, replayed: true });
        if (record.status === 'failed') return res.status(record.errorStatus || 503).json({ message: record.errorMessage });
        return res.status(409).json({ message: 'Speech is still processing. Retry the same recording shortly.' });
      }
      try {
        const result = await transcribeVoice({ file: req.file, durationSeconds: req.body.durationSeconds, tenantId: req.tenantId });
        record.status = 'succeeded';
        record.text = result.text;
        await record.save();
        return sendSuccess(res, result);
      } catch (error) {
        record.status = 'failed';
        record.errorStatus = error.status || 503;
        record.errorMessage = error.status ? error.message : 'Speech service unavailable. Use manual POS.';
        await record.save();
        return res.status(record.errorStatus).json({ message: record.errorMessage });
      }
    } catch (error) {
      return res.status(error.status || 503).json({ message: error.status ? error.message : 'Speech service unavailable. Use manual POS.' });
    }
  });
});

router.post('/order', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), posLimiter, [
  body('items').isArray({ min: 1, max: 100 }),
  body('items.*.productId').isMongoId(),
  body('items.*.variantId').isMongoId(),
  body('items.*.qty').optional().isInt({ min: 1, max: 1000 }),
  body('items.*.quantityBase').optional().isInt({ min: 1, max: 1000000000000 }),
  body('items.*.amountMinor').optional().isInt({ min: 1, max: 1000000000000 }),
  body('items.*.actualQuantityBase').optional().isInt({ min: 1, max: 1000000000000 }),
  body('items.*.rateMinor').optional().isInt({ min: 1, max: 1000000000000 }),
  body('items.*.confirmActualMeasurement').optional().isBoolean(),
  body('items.*.price').optional().isFloat({ gt: 0 }),
  body('paymentMethod').optional().isIn(['counter', 'upi_id', 'credit']),
  body('payments').optional().isObject().bail()
    .custom((value) => value && !Array.isArray(value) && Object.keys(value).every((key) => ['cash', 'upi'].includes(key))),
  body('payments.cash').optional().isFloat({ min: 0 }),
  body('payments.upi').optional().isFloat({ min: 0 }),
  body('saleType').optional().isIn(['instant', 'parcha']),
  body('billId').optional().isMongoId(),
  body('billVersion').optional().isInt({ min: 1 }),
  body('counterPending').optional().isBoolean(),
  body('packingAssigneeId').optional({ nullable: true }).isMongoId(),
  body('udharCustomerId').optional().isString().bail().isMongoId()
    .withMessage('Choose a valid Udhar account.'),
  body('customerName').customSanitizer(trimText)
    .custom((name) => name === undefined || (typeof name === 'string' && name.length <= 80))
    .withMessage('Enter a customer name of up to 80 characters.')
    .bail()
    .custom((name, { req }) => req.body.paymentMethod !== 'credit' || req.body.udharCustomerId !== undefined
      || Boolean(name && name.toLowerCase() !== 'walk-in customer'))
    .withMessage('Enter the customer name for Udhar.'),
  body('customerPhone').customSanitizer(trimText)
    .custom((phone, { req }) => req.body.paymentMethod !== 'credit' || req.body.udharCustomerId !== undefined
      || (phone != null && phone !== ''))
    .withMessage('Enter the customer mobile number for Udhar.')
    .bail()
    .custom((phone) => phone == null || phone === '' || (typeof phone === 'string' && /^[6-9]\d{9}$/.test(phone)))
    .withMessage('Enter a valid 10-digit Indian mobile number.'),
  body('overallDiscount').optional().isFloat({ min: 0 }),
  body('note').optional().isString().isLength({ max: 500 }),
  validate,
], createPOSOrder);
router.get('/udhar-customer', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), [
  query('phone').isString().bail().matches(/^[6-9]\d{9}$/)
    .withMessage('Enter a valid 10-digit Indian mobile number.'),
  validate,
], getPOSUdharCustomer);
router.get('/orders', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), getPOSOrders);
router.get('/udhar-customers', staffRoles, requirePermission(PERMISSIONS.POS_ACCESS), accountReadLimiter, [
  query('search').optional().isString().isLength({ max: 80 }),
  validate,
], getPOSUdharCustomers);

export default router;
