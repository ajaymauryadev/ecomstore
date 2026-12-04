import Store from '../../models/Store.js';
import { emitToTenantPermission, emitToUser, emitToWorkers } from '../../config/socket.js';
import { evaluateStoredPolicy } from '../../services/storePolicy.service.js';

export const ONLINE_PAYMENT_METHODS = ['upi_qr', 'upi_id', 'bank_transfer', 'gateway'];

export const safeEmitTenant = (tenantId, permission, event, data) => {
  try { emitToTenantPermission(tenantId, permission, event, data); } catch {}
};
export const safeEmitUser = (userId, event, data, tenantId) => {
  try { emitToUser(userId, event, data, tenantId); } catch {}
};
export const refreshWorkers = (order) => {
  try { emitToWorkers(order.tenantId, 'order:updated', { orderId: order._id, status: order.status }); } catch {}
};

/* ─── Internal helpers ────────────────────────────── */
export const findStore = async (slug, activity = 'browse') => {
  const store = await Store.findOne({ slug });
  return (await evaluateStoredPolicy(store, { activity })).allowed ? store : null;
};
