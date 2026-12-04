import { Router } from 'express';
import { body } from 'express-validator';
import { protect } from '../middleware/auth.js';
import { requireRole } from '../middleware/roleCheck.js';
import {
  getSystemStats, getStores, getStoreDetail, createStore,
  updateStoreSubscription, toggleStoreStatus, updateStoreModules,
  updateStorePolicy, updateOrganizationStatus,
  updateStoreLimits, logSupportAccess, getSupportAccessLogs,
  getOrganizations, getOrganizationDetail, updateOrganizationQuota,
  createSupportGrant, revokeSupportGrant, getSupportGrant, getSupportData,
} from '../controllers/superAdmin.controller.js';
import { getAuditLogs } from '../controllers/auditLog.controller.js';
import { validate } from '../middleware/validate.js';
import { listAdminRequests, approveRequest, rejectRequest,
  getAdminRequestNotifications, readAdminRequestNotification } from '../controllers/storeRequest.controller.js';
import { STORE_MODULES } from '../services/storeProvisioning.service.js';
import { previewDeletion, deleteArchivedStore, retryStoreDeletion } from '../controllers/storeDeletion.controller.js';

const router = Router();
router.use(protect, requireRole('super_admin'));

router.get('/stats', getSystemStats);
router.get('/stores/:id/deletion-preview', previewDeletion);
router.post('/stores/:id/permanent-deletion', deleteArchivedStore);
router.post('/stores/:id/permanent-deletion/retry', retryStoreDeletion);
router.get('/organizations', getOrganizations);
router.get('/store-requests', listAdminRequests);
router.get('/store-request-notifications', getAdminRequestNotifications);
router.patch('/store-request-notifications/:id/read', readAdminRequestNotification);
router.post('/store-requests/:id/approve', [
  body('plan').optional().isIn(['trial', 'basic', 'premium', 'enterprise', 'free', 'starter', 'pro',
    'monthly', 'yearly', 'custom', 'temporary_free']),
  body('enabledModules').optional().isArray({ max: 20 }),
  body('enabledModules.*').optional().isIn(STORE_MODULES),
  body('publicStorefrontEnabled').optional().isBoolean().toBoolean(),
  body('onlineOrderingEnabled').optional().isBoolean().toBoolean(), validate,
], approveRequest);
router.post('/store-requests/:id/reject', [body('reason').isString().trim().notEmpty().isLength({ max: 500 }), validate], rejectRequest);
router.get('/organizations/:id', getOrganizationDetail);
router.patch('/organizations/:id/quota', [
  body('maxStores').optional({ nullable: true }).custom((value) => value === null ||
    (Number.isInteger(value) && value >= 1 && value <= 1000000)),
  body('mayRequestStores').optional().isBoolean().toBoolean(),
  validate,
], updateOrganizationQuota);
router.get('/stores', getStores);
router.post('/stores', [
  body('ownerName').optional().trim().notEmpty().isLength({ max: 80 }),
  body('organizationId').optional().isMongoId(),
  body('ownerPhone').if((value, { req }) => !req.body.organizationId).matches(/^[6-9]\d{9}$/),
  body('ownerEmail').if((value, { req }) => !req.body.organizationId).isEmail().normalizeEmail(),
  body('ownerPassword').if((value, { req }) => !req.body.organizationId).isLength({ min: 10, max: 128 }),
  body('storeName').trim().notEmpty().isLength({ max: 100 }),
  body('storeSlug').matches(/^[a-z0-9-]{3,50}$/),
  body('plan').optional().isIn(['trial', 'basic', 'premium', 'enterprise']),
  body('address').optional().isObject(),
  body('address.*').optional().isString().trim().isLength({ max: 200 }),
  body('contact').optional().isObject(),
  body('contact.phone').optional({ checkFalsy: true }).matches(/^[+]?[0-9 -]{7,20}$/),
  body('contact.email').optional({ checkFalsy: true }).isEmail().normalizeEmail(),
  body('enabledModules').optional().isArray({ max: 20 }),
  body('enabledModules.*').optional().isIn(STORE_MODULES),
  body('publicStorefrontEnabled').optional().isBoolean().toBoolean(),
  body('onlineOrderingEnabled').optional().isBoolean().toBoolean(),
  validate,
], createStore);
router.get('/stores/:id', getStoreDetail);
router.patch('/stores/:id/subscription', [
  body('plan').optional().isIn(['trial', 'basic', 'premium', 'enterprise', 'free', 'starter', 'pro',
    'monthly', 'yearly', 'custom', 'temporary_free', 'lifetime_free']),
  body('expiresAt').optional().isISO8601(),
  body('isActive').optional().isBoolean().toBoolean(),
  body('price').optional({ nullable: true }).isFloat({ min: 0 }).toFloat(),
  body('paymentRef').optional().isString().isLength({ max: 200 }),
  validate,
], updateStoreSubscription);
router.patch('/stores/:id/policy', [
  body('administrativeStatus').optional().isIn(['active', 'suspended', 'archived']),
  body('publicStorefrontEnabled').optional().isBoolean().toBoolean(),
  body('onlineOrderingEnabled').optional().isBoolean().toBoolean(),
  validate,
], updateStorePolicy);
router.patch('/organizations/:id/status', [
  body('status').isIn(['active', 'suspended']), validate,
], updateOrganizationStatus);
router.patch('/stores/:id/toggle', toggleStoreStatus);
router.patch('/stores/:id/modules', [
  body('enabledModules').isArray({ max: 20 }),
  body('enabledModules.*').isString(),
  validate,
], updateStoreModules);
router.patch('/stores/:id/limits', [
  body('maxProducts').optional().isInt({ min: 1, max: 1000000 }),
  body('maxOrdersPerMonth').optional().isInt({ min: 1, max: 10000000 }),
  body('maxStaff').optional().isInt({ min: 1, max: 10000 }),
  body('maxCustomers').optional().isInt({ min: 1, max: 10000000 }),
  validate,
], updateStoreLimits);
router.post('/stores/:id/support-access', [
  body('reason').trim().notEmpty().isLength({ max: 500 }),
  validate,
], logSupportAccess);
router.post('/stores/:id/support-grants', [
  body('reason').isString().trim().notEmpty().isLength({ max: 500 }),
  body('operations').optional().isArray({ max: 4 }),
  body('password').optional().isString(), validate,
], createSupportGrant);
router.get('/stores/:id/support-grants/:grantId', getSupportGrant);
router.get('/stores/:id/support-grants/:grantId/data', getSupportData);
router.delete('/stores/:id/support-grants/:grantId', revokeSupportGrant);
router.get('/stores/:id/support-access', getSupportAccessLogs);
router.get('/audit-logs', getAuditLogs);

export default router;
