import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import CounterBill from '../models/CounterBill.js';
import Order from '../models/Order.js';
import UdharCustomer from '../models/UdharCustomer.js';
import { fromMinorUnits, toMinorUnits } from '../utils/money.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/response.js';
import { runInTransaction } from '../utils/transaction.js';
import { executeBillingCommand, billTotals, buildLines } from '../services/billing.service.js';
import { syncBillReservation } from '../services/counterReservation.service.js';

const keyValid = (key) => typeof key === 'string' && /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/.test(key);
const own = (req) => ({ tenantId: req.tenantId, actorId: req.user._id });
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const billId = (req) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw new AppError('Invalid bill ID.', 400);
  return req.params.id;
};

export const listCounterBills = asyncHandler(async (req, res) => {
  const bills = await CounterBill.find({ ...own(req), status: { $in: ['open', 'held'] } })
    .sort({ updatedAt: -1 }).limit(50);
  sendSuccess(res, { bills });
});

export const getCounterBill = asyncHandler(async (req, res) => {
  const bill = await CounterBill.findOne({ ...own(req), _id: billId(req) });
  if (!bill) throw new AppError('Bill not found.', 404);
  bill.totals = billTotals(bill);
  sendSuccess(res, { bill });
});

export const commandCounterBill = asyncHandler(async (req, res) => {
  const bill = await executeBillingCommand(req, billId(req), req.body);
  sendSuccess(res, { bill });
});

export const createCounterBill = asyncHandler(async (req, res) => {
  const { actionKey, displayName = '', customerId, counterId = 'default', previousBillId } = req.body;
  if (!keyValid(actionKey) || typeof displayName !== 'string' || displayName.trim().length > 80 ||
      !keyValid(counterId) || (customerId && !mongoose.isValidObjectId(customerId)) ||
      (previousBillId && !mongoose.isValidObjectId(previousBillId))) {
    throw new AppError('Invalid bill creation request.', 400);
  }
  const filter = { ...own(req), createKey: actionKey };
  let bill = await CounterBill.findOne(filter);
  if (bill) {
    if ((!customerId && bill.displayName !== displayName.trim()) || bill.counterId !== counterId ||
        String(bill.udharCustomerId || '') !== String(customerId || '') ||
        (previousBillId && String(bill.previousBillIds?.[0]) !== String(previousBillId)))
      throw new AppError('Action key already used for another bill.', 409);
    req.skipSavedDataChange = true;
    return sendSuccess(res, { bill });
  }
  try {
    bill = await runInTransaction(async (session) => {
      let customer = null;
      if (customerId) {
        customer = await UdharCustomer.findOne({ _id: customerId, tenantId: req.tenantId }).session(session);
        if (!customer) throw new AppError('Customer not found in this store.', 404);
        if (displayName.trim() && displayName.trim() !== customer.name) throw new AppError('Customer ID and name disagree.', 409);
      }
      const active = await CounterBill.findOne({ ...own(req), counterId, active: true }).session(session);
      const previous = previousBillId ? await CounterBill.findOne({ ...own(req), counterId,
        _id: previousBillId, status: { $in: ['open', 'held'] } }).session(session) : active;
      if (previousBillId && !previous) throw new AppError('Previous bill was not found in this counter.', 404);
      if (active) {
        active.status = 'held'; active.active = false; active.version += 1;
        await active.save({ session });
      }
      const [created] = await CounterBill.create([{ ...filter, counterId, active: true,
        previousBillIds: previous ? [previous._id, ...(previous.previousBillIds || [])].slice(0, 50) : [],
        displayName: customer?.name || displayName.trim(), udharCustomerId: customer?._id || null }], { session });
      return created;
    }, { req, tenantId: req.tenantId });
  } catch (error) {
    if (error.code !== 11000) throw error;
    bill = await CounterBill.findOne(filter);
    if (!bill) throw new AppError('Bill creation is still being confirmed.', 503);
    req.skipSavedDataChange = true;
    return sendSuccess(res, { bill });
  }
  sendSuccess(res, { bill }, 201);
});

const normalizeLines = (lines) => {
  if (!Array.isArray(lines) || lines.length > 100) throw new AppError('A bill can contain at most 100 lines.', 400);
  const ids = new Set();
  return lines.map((line) => {
    if (!line || !keyValid(line.lineId) || ids.has(line.lineId) ||
        !mongoose.isValidObjectId(line.productId) || !mongoose.isValidObjectId(line.variantId)) {
      throw new AppError('Invalid or duplicate bill line.', 400);
    }
    ids.add(line.lineId);
    const values = ['qty', 'quantityBase', 'amountMinor', 'actualQuantityBase'];
    for (const field of values) if (line[field] != null && (!Number.isSafeInteger(line[field]) || line[field] <= 0 || line[field] > 1e12)) {
      throw new AppError(`Invalid ${field}.`, 400);
    }
    if (!line.qty && !line.quantityBase && !line.amountMinor) throw new AppError('Bill line needs a quantity or amount.', 400);
    if (line.price != null && (!Number.isFinite(line.price) || line.price <= 0)) throw new AppError('Invalid price.', 400);
    if (line.view != null && JSON.stringify(line.view).length > 1000) throw new AppError('Bill line display is too large.', 400);
    return Object.fromEntries(['lineId', 'productId', 'variantId', ...values, 'confirmActualMeasurement', 'price', 'view']
      .filter((field) => line[field] !== undefined).map((field) => [field, line[field]]));
  });
};

export const changeCounterBill = asyncHandler(async (req, res) => {
  const id = billId(req);
  const { actionKey, version, displayName, customerId, status, lines } = req.body;
  if (!keyValid(actionKey) || !Number.isSafeInteger(version) || version < 1 ||
      (displayName !== undefined && (typeof displayName !== 'string' || displayName.trim().length > 80)) ||
      (status !== undefined && !['open', 'held', 'void'].includes(status)) ||
      (customerId !== undefined && customerId !== null && !mongoose.isValidObjectId(customerId))) {
    throw new AppError('Invalid bill action.', 400);
  }
  const normalized = lines === undefined ? undefined : normalizeLines(lines);
  const digest = hash([version, displayName, customerId, status, normalized]);
  const bill = await runInTransaction(async (session) => {
    const current = await CounterBill.findOne({ ...own(req), _id: id }).session(session);
    if (!current) throw new AppError('Bill not found.', 404);
    const prior = current.actions.find((action) => action.key === actionKey);
    if (prior) {
      if (prior.hash !== digest) throw new AppError('Action key already used with different changes.', 409);
      req.skipSavedDataChange = true;
      return current;
    }
    if (current.status === 'finalized' || current.status === 'void') throw new AppError('Bill is closed.', 409);
    if (current.version !== version) throw new AppError('Bill changed on another device. Reload it.', 409);
    if (customerId !== undefined) {
      const customer = customerId ? await UdharCustomer.findOne({ _id: customerId, tenantId: req.tenantId }).session(session) : null;
      if (customerId && !customer) throw new AppError('Customer not found in this store.', 404);
      if (customer && displayName !== undefined && displayName.trim() !== customer.name) throw new AppError('Customer ID and name disagree.', 409);
      current.udharCustomerId = customer?._id || null;
      if (customer) current.displayName = customer.name;
    }
    if (displayName !== undefined && !customerId) current.displayName = displayName.trim();
    if (normalized !== undefined) {
      current.lines = await buildLines(req, normalized, session, current.reservedLines);
    }
    if (status === 'void') {
      await syncBillReservation({ bill: current, lines: [], tenantId: req.tenantId, actorId: req.user._id, session });
      current.active = false;
      current.status = 'void';
    } else if (status === 'held') { current.active = false; current.status = 'held'; }
    else if (status === 'open') {
      const other = await CounterBill.findOne({ ...own(req), counterId: current.counterId, active: true,
        _id: { $ne: current._id } }).session(session);
      if (other) { other.status = 'held'; other.active = false; other.version += 1; await other.save({ session }); }
      current.status = 'open'; current.active = true;
    }
    if (status !== 'void' && normalized !== undefined)
      await syncBillReservation({ bill: current, tenantId: req.tenantId, actorId: req.user._id, session });
    current.version += 1;
    current.actions.push({ key: actionKey, hash: digest, version: current.version });
    await current.save({ session });
    if (status === 'void' && current.previousBillIds?.length) {
      const anotherActive = await CounterBill.exists({ ...own(req), counterId: current.counterId, active: true }).session(session);
      if (!anotherActive) for (const previousId of current.previousBillIds) {
        const previous = await CounterBill.findOne({ ...own(req), counterId: current.counterId,
          _id: previousId, status: { $in: ['open', 'held'] } }).session(session);
        if (!previous) continue;
        previous.status = 'open'; previous.active = true; previous.version += 1;
        await previous.save({ session });
        break;
      }
    }
    return current;
  }, { req, tenantId: req.tenantId });
  sendSuccess(res, { bill });
});

export const settleCounterBill = asyncHandler(async (req, res) => {
  const id = billId(req);
  const { actionKey, method, amount } = req.body;
  if (!keyValid(actionKey) || !['cash', 'upi'].includes(method)) throw new AppError('Invalid settlement action.', 400);
  const amountMinor = toMinorUnits(amount, 'settlement amount', { allowZero: false });
  const digest = hash([method, amountMinor]);
  const order = await runInTransaction(async (session) => {
    const bill = await CounterBill.findOne({ ...own(req), _id: id, status: 'finalized' }).session(session);
    if (!bill?.orderId) throw new AppError('Finalized bill not found.', 404);
    const current = await Order.findOne({ _id: bill.orderId, tenantId: req.tenantId, counterBillId: bill._id }).session(session);
    if (!current || current.status !== 'delivered' || current.udharCustomerId || !current.settlement?.version) {
      throw new AppError('This bill has no counter settlement.', 409);
    }
    const prior = current.counterSettlementActions?.find((action) => action.key === actionKey);
    if (prior) {
      if (prior.hash !== digest) throw new AppError('Settlement key reused with different details.', 409);
      req.skipSavedDataChange = true;
      return current;
    }
    const pendingMinor = toMinorUnits(current.settlement.pending ?? 0);
    if (amountMinor > pendingMinor) throw new AppError('Payment exceeds the remaining amount.', 400);
    const now = new Date();
    current.checkoutPayments.push({ method, amount: fromMinorUnits(amountMinor), paidAt: now });
    current.counterSettlementActions ??= [];
    current.counterSettlementActions.push({ key: actionKey, hash: digest, amount: fromMinorUnits(amountMinor), method, at: now });
    current.receivedAmount = fromMinorUnits(toMinorUnits(current.receivedAmount ?? 0) + amountMinor);
    current.settlement.pending = fromMinorUnits(pendingMinor - amountMinor);
    current.settlement.collected = fromMinorUnits(toMinorUnits(current.settlement.collected ?? 0) + amountMinor);
    current.settlement.lastPaymentAt = now;
    current.settlement.version += 1;
    if (pendingMinor === amountMinor) {
      current.settlement.clearedAt = now;
      current.recordPayment(now);
    } else current.paymentStatus = 'partial';
    await current.save({ session });
    return current;
  }, { req, tenantId: req.tenantId });
  sendSuccess(res, { order });
});
