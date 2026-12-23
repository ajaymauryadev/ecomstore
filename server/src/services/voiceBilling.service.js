import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import CounterBill from '../models/CounterBill.js';
import Product from '../models/Product.js';
import UdharCustomer from '../models/UdharCustomer.js';
import { namedDrafts } from './retailRetrieval.js';
import Order from '../models/Order.js';
import { AppError } from '../utils/AppError.js';
import { hasPermission, PERMISSIONS } from '../constants/permissions.js';
import { parseBaseQuantity } from '../utils/measurement.js';
import { executeBillingCommand, billTotals, editableItem } from './billing.service.js';
import { syncBillReservation } from './counterReservation.service.js';
import { createCounterBill, changeCounterBill, settleCounterBill } from '../controllers/counterBill.controller.js';
import { createPOSOrder } from '../controllers/pos.controller.js';
import { normalizeCommand } from './retailCommand.parser.js';
import { pendingMethod } from './retailUnderstanding.js';
import { summarizeVoiceBill } from './voiceBillSummary.js';
import { bindSemanticRequest } from './retailSemanticRequest.js';

// Existing HTTP controllers contain the counter transition and checkout transactions.
// Adapt only these fixed operations; no model-provided route, body, or price is accepted.
async function callCounter(handler, req, { id, body, key } = {}) {
  let response;
  let rejected;
  const actionReq = { ...req, params: { id }, body, method: 'POST',
    originalUrl: key ? '/api/v1/pos/order' : id ? '/api/v1/pos/bills/' + id : '/api/v1/pos/bills',
    get: (name) => name === 'Idempotency-Key' ? key : undefined };
  const res = { status(code) { this.code = code; return this; }, json(value) { response = value; return this; } };
  await handler(actionReq, res, (error) => { rejected = error; });
  if (rejected) throw rejected;
  if (!response?.data) throw new AppError('Billing result unavailable.', 503);
  return response.data;
}

const own = (req, counterId) => ({ tenantId: req.tenantId, actorId: req.user._id, counterId });
const money = (minor) => `${(minor / 100).toFixed(2)} rupaye`;
const validMinor = (n) => Number.isSafeInteger(n) && n > 0 && n <= 100_000_000;
const billResult = (bill, message, extra = {}) => ({ status: 'applied', bill, billId: String(bill._id),
  billVersion: bill.version, totals: bill.totals || billTotals(bill), message, ...extra });

function itemCommand(item, ids, product) {
  const variant = product?.variants.id(ids.variantId);
  if (!variant?.isActive || String(product._id) !== ids.productId) throw new AppError('Product changed. Say the item again.', 409);
  if (item.kind === 'count' && !variant.measurement && Number.isSafeInteger(item.quantity))
    return { productId: ids.productId, variantId: ids.variantId, qty: item.quantity };
  if (item.kind === 'measured' && variant.measurement?.dimension === item.dimension)
    return { productId: ids.productId, variantId: ids.variantId,
      quantityBase: parseBaseQuantity(String(item.quantity), item.unit, item.dimension, variant.measurement.incrementBase) };
  if (item.kind === 'amount' && variant.measurement && validMinor(item.amountMinor))
    return { productId: ids.productId, variantId: ids.variantId, amountMinor: item.amountMinor };
  throw new AppError('Quantity or unit does not match the item. Say it again.', 400);
}

function newQuantity(line, action) {
  if (!line || !Number.isFinite(action.quantity) || action.quantity <= 0 || action.quantity > 1000000)
    throw new AppError('Which quantity? Say it again.', 409);
  if (line.qty) {
    if (!Number.isSafeInteger(action.quantity) || action.quantity > 1000 ||
        /(?:kg|kilo|gram|liter|litre|ml|किलो|ग्राम|लीटर|रुपये|रुपए|rupaye|rs)/iu.test(action.unit || ''))
      throw new AppError('Say a whole piece count for this item.', 400);
    return { qty: action.quantity };
  } else if (line.amountMinor) {
    if (!/(?:रुपये|रुपए|rupaye|rs)/iu.test(action.unit || ''))
      throw new AppError('Say the new rupee amount for this item.', 400);
    return { amountMinor: Math.round(action.quantity * 100) };
  } else {
    if (!action.unit || /(?:पीस|piece|packet|पैकेट|रुपये|रुपए|rupaye|rs)/iu.test(action.unit))
      throw new AppError('Say kilo, gram, litre or millilitre for this item.', 400);
    return { quantityBase: parseBaseQuantity(String(action.quantity), action.unit,
      line.view.measurement.dimension, line.view.measurement.incrementBase) };
  }
}

// Prepare the final line set without writing intermediate actions. The normal
// versioned replace_lines transaction recalculates totals and reserves stock once.
async function draftItems(req, bill, changes) {
  const invalid = () => new AppError('Bill unchanged. Check the items and units.', 409);
  if (!Array.isArray(changes) || changes.length < 2 || changes.length > 4 || !bill.active) throw invalid();
  const items = bill.lines.map(editableItem);
  const seen = new Set();
  for (const change of changes) {
    const { op, productId, variantId, lineId } = change;
    if (!mongoose.isValidObjectId(productId) || !mongoose.isValidObjectId(variantId) ||
        seen.has(variantId) || !['remove', 'set', 'add'].includes(op)) throw invalid();
    seen.add(variantId);
    const line = bill.lines.find(entry => String(entry.variantId) === variantId);
    if (line?.lineId !== lineId || line?.actualQuantityBase || (!line && op !== 'add') ||
        line && String(line.productId) !== productId) throw invalid();
    const index = items.findIndex(entry => String(entry.variantId) === variantId);
    if (op === 'remove') items.splice(index, 1);
    else if (op === 'set') Object.assign(items[index], newQuantity(line, change));
    else {
      const product = await Product.findOne({ _id: productId, tenantId: req.tenantId, isActive: true });
      const item = itemCommand(change, change, product);
      if (!line) items.push(item);
      else {
        const key = line.qty ? 'qty' : line.amountMinor ? 'amountMinor' : 'quantityBase';
        if (!Number.isSafeInteger(item[key]) || item[key] < 1) throw invalid();
        items[index][key] += item[key];
      }
    }
  }
  if (!items.length) throw invalid();
  return items;
}

async function activeBill(req, counterId) { return CounterBill.findOne({ ...own(req, counterId), active: true }); }
async function targetBill(req, counterId, action, context) {
  const active = await activeBill(req, counterId);
  if (String(active?._id || '') !== String(context.billId || '') || active?.version !== (context.billVersion ?? undefined))
    throw new AppError('Bill changed. Say the command again.', 409);
  if (action.destination && ['finalize', 'resume'].includes(action.kind)) {
    const { id, version } = action.destination;
    const target = String(active?._id) === id ? active : await CounterBill.findOne({
      ...own(req, counterId), _id: id, status: { $in: ['open', 'held'] },
    });
    if (!target || target.version !== version) throw new AppError('Bill changed. Say the command again.', 409);
    return target;
  }
  if (action.kind === 'new_sale') {
    const created = await callCounter(createCounterBill, req, { body: { actionKey: context.utteranceId,
      displayName: '', counterId, previousBillId: active?._id } });
    return created.bill;
  }
  if (action.targetName === 'quick') {
    const created = await callCounter(createCounterBill, req, { body: { actionKey: context.utteranceId,
      displayName: '', counterId, previousBillId: active?._id } });
    return created.bill;
  }
  if (action.targetName === 'context' || !action.targetName) {
    return active;
  }
  const open = await CounterBill.find({ ...own(req, counterId), status: { $in: ['open', 'held'] } }).limit(50);
  const matches = open.filter((bill) => action.customerId ? String(bill.udharCustomerId || '') === action.customerId ||
    (!bill.udharCustomerId && normalizeCommand(bill.displayName) === normalizeCommand(action.targetName)) :
    normalizeCommand(bill.displayName) === normalizeCommand(action.targetName));
  if (matches.length > 1) throw new AppError('Which bill? Say the customer again.', 409);
  if (!matches[0]) throw new AppError('Named bill not found.', 404);
  return matches[0];
}

// Reverse only a proven single addition. Reservation release, destination
// reservation and the active-bill switch share the same Mongo transaction.
async function restoreSource(req, source, action, item, session) {
  const invalid = () => new AppError('Previous addition changed. Bill unchanged.', 409);
  const undo = source?.undo;
  const last = source?.actions.at(-1);
  if (!undo || undo.version !== source.version || last?.key !== action.transferKey ||
      last.version !== source.version || source.discountMinor || undo.discountMinor) throw invalid();
  const line = source.lines.find(row => row.lineId === action.lineId);
  if (!line || line.actualQuantityBase || String(line.productId) !== item.productId ||
      String(line.variantId) !== item.variantId) throw invalid();
  const before = undo.lines.find(entry => entry.lineId === line.lineId);
  const field = item.qty ? 'qty' : item.amountMinor ? 'amountMinor' : 'quantityBase';
  if (line[field] !== (before?.[field] || 0) + item[field] ||
      source.lines.length !== undo.lines.length + (before ? 0 : 1)) throw invalid();
  source.lines = undo.lines;
  source.undo = null;
  source.totals = billTotals(source);
  await syncBillReservation({ bill: source, tenantId: req.tenantId, actorId: req.user._id, session });
}

async function addToNamedBill(req, counterId, action, context, items) {
  const { targetName, namedBill, customerId } = action;
  const scope = own(req, counterId);
  const id = namedBill?.id || new mongoose.Types.ObjectId();
  const command = { type: 'add_items', actionKey: context.utteranceId, version: namedBill?.version ?? 1, items };
  const saved = await executeBillingCommand(req, id, command, async session => {
    const open = await CounterBill.find({ ...scope, status: { $in: ['open', 'held'] } })
      .select('displayName udharCustomerId active status version previousBillIds').limit(51).session(session);
    let active = open.find(entry => entry.active);
    const matches = namedDrafts(open, targetName, customerId);
    if (open.length > 50 || matches.length > 1 ||
        String(active?._id || '') !== String(context.billId || '') || active?.version !== (context.billVersion ?? undefined) ||
        String(matches[0]?._id || '') !== (namedBill?.id || '') || matches[0]?.version !== namedBill?.version)
      throw new AppError('Bill changed. Say the command again.', 409);
    const target = matches.length ? await CounterBill.findOne({ ...scope, _id: id }).session(session) : null;
    if (action.transferKey) {
      if (!active || target?.active || items.length !== 1) throw new AppError('Bill changed.', 409);
      active = await CounterBill.findOne({ ...scope, _id: active._id, active: true }).session(session);
      await restoreSource(req, active, action, items[0], session);
    }
    if (target?.active) return target;
    if (target?.actions.some(entry => entry.key === context.utteranceId))
      throw new AppError('This item was already added.', 409);
    let customer;
    if (!target && customerId) {
      customer = await UdharCustomer.findOne({ _id: customerId, tenantId: req.tenantId, isActive: true })
        .select('name').session(session);
      if (!customer) throw new AppError('Customer changed. Say the name again.', 409);
    }
    if (active) {
      active.active = false;
      active.status = 'held';
      active.version += 1;
      await active.save({ session });
    }
    if (target) {
      target.active = true;
      target.status = 'open';
      return target;
    }
    return new CounterBill({ ...scope, _id: id, active: true, createKey: context.utteranceId,
      displayName: customer?.name || targetName, udharCustomerId: customer?._id || null,
      previousBillIds: active ? [active._id, ...active.previousBillIds].slice(0, 50) : [] });
  });
  const message = saved.displayName + (action.transferKey ? ' के बिल में पिछला सामान भेज दिया।' : ' के बिल में जोड़ दिया।');
  return billResult(saved, action.readSavedTotal === true ?
    message + ' कुल ' + money(billTotals(saved).grandTotalMinor) + '.' : message);
}

async function switchTo(req, bill) {
  if (bill.active) return bill;
  const changed = await callCounter(changeCounterBill, req, { id: String(bill._id), body: {
    actionKey: randomUUID(), version: bill.version, status: 'open' } });
  return changed.bill;
}

async function checkout(req, bill, utteranceId, cashMinor = 0, upiMinor = 0, credit = false, downloadPdf = false) {
  if (!bill.lines?.length) throw new AppError('Bill is empty.', 400);
  const total = billTotals(bill).grandTotalMinor;
  const paidMinor = Math.min(total, cashMinor + upiMinor);
  const body = { billId: String(bill._id), billVersion: bill.version,
    items: bill.lines.map((line) => ({ productId: String(line.productId), variantId: String(line.variantId),
      ...Object.fromEntries(['qty', 'quantityBase', 'amountMinor', 'actualQuantityBase', 'confirmActualMeasurement', 'price']
        .filter((key) => line[key] !== undefined).map((key) => [key, line[key]])) })),
    customerName: bill.displayName || '', saleType: 'instant', paymentMethod: credit ? 'credit' : 'counter',
    ...(credit && { udharCustomerId: String(bill.udharCustomerId) }),
    payments: { cash: Math.min(cashMinor, total) / 100, upi: Math.min(upiMinor, total - Math.min(cashMinor, total)) / 100 },
    counterPending: !credit && paidMinor < total, overallDiscount: (bill.discountMinor || 0) / 100 };
  const result = await callCounter(createPOSOrder, req, { body, key: utteranceId });
  return { status: 'applied', finalized: true, downloadPdf, billId: String(bill._id), orderId: String(result.order._id), order: result.order,
    message: credit ? `${money(total)} udhar darj hua.` : cashMinor > total ? `${money(total)} hue. ${money(cashMinor - total)} wapas.` :
      paidMinor ? `${money(paidMinor)} mile.` : `${money(total)} hue. Payment baaki hai.` };
}

/** Executes one bounded, typed command after interpretation; IDs and rates are rechecked by shared services. */
export async function executeVoiceBilling(req, counterId, interpretation, utteranceId) {
  if (!req?.tenantId || !req.user?._id || !hasPermission(req.user, PERMISSIONS.POS_ACCESS) ||
      !/^[a-f0-9-]{36}$/i.test(utteranceId || '')) throw new AppError('Voice billing unavailable for this operator.', 403);
  const action = interpretation?.action;
  const context = { ...interpretation?.context, utteranceId };
  if (!action || action.kind === 'sequence') throw new AppError('Say one billing action at a time.', 400);
  if (action.kind === 'read_bill') {
    const { id, version } = action.destination || {};
    if (!mongoose.isValidObjectId(id) || !Number.isSafeInteger(version))
      throw new AppError('बिल फिर से चुनिए।', 400);
    const selected = await CounterBill.findOne({ ...own(req, counterId), _id: id,
      status: { $in: ['open', 'held'] } });
    if (!selected || selected.version !== version) throw new AppError('बिल बदल गया। फिर पूछिए।', 409);
    const totals = billTotals(selected);
    return { status: 'lookup', billId: String(selected._id), billVersion: selected.version,
      totals, message: summarizeVoiceBill(selected, totals) };
  }
  if (action.kind === 'pending_payment' && (!action.method || pendingMethod(interpretation.evidence) !== action.method))
    throw new AppError('Payment instruction unclear. Bill unchanged.', 400);
  if (action.kind === 'lookup') {
    const ids = action.resolvedItems?.[0];
    if (!mongoose.isValidObjectId(ids?.productId) || !mongoose.isValidObjectId(ids?.variantId)) throw new AppError('Say the product again.', 400);
    const product = await Product.findOne({ _id: ids.productId, tenantId: req.tenantId, isActive: true });
    const variant = product?.variants.id(ids.variantId);
    if (!variant?.isActive) throw new AppError('Product unavailable.', 404);
    const rateMinor = variant.measurement?.rate.offerMinor ?? variant.measurement?.rate.retailMinor ??
      Math.round(Number(variant.offerPrice ?? variant.retailPrice) * 100);
    return { status: 'lookup', message: `${product.name} ${variant.name}: ${money(rateMinor)}; stock ${variant.stock}.`,
      product: product.name, variant: variant.name, stock: variant.stock, rateMinor };
  }
  if (['debt_collection', 'customer_balance', 'assign_customer'].includes(action.kind))
    throw new AppError('This voice action is not available yet. Use the existing POS control.', 400);
  let preparedItems;
  if (action.kind === 'add_items') {
    if (!Array.isArray(action.items) || action.items.length < 1 || action.items.length > 12 ||
        action.items.length !== action.resolvedItems?.length) throw new AppError('Say the items again.', 400);
    preparedItems = [];
    if (action.semanticBound && !interpretation.semanticRequest)
      throw new AppError('Semantic request missing. Say the item again.', 409);
    if (interpretation.semanticRequest) {
      const products = await Product.find({ tenantId: req.tenantId, isActive: true })
        .select('name brand aliases variants').limit(10001).lean();
      const rebound = bindSemanticRequest(interpretation.evidence, interpretation.semanticRequest, products);
      if (rebound?.status !== 'proposal' ||
          rebound.action.resolvedItems[0].productId !== action.resolvedItems[0].productId ||
          rebound.action.resolvedItems[0].variantId !== action.resolvedItems[0].variantId ||
          JSON.stringify(rebound.action.items[0]) !== JSON.stringify(action.items[0]))
        throw new AppError('Product or quantity changed. Say the item again.', 409);
    }
    for (let i = 0; i < action.items.length; i += 1) {
      const ids = action.resolvedItems[i];
      if (!mongoose.isValidObjectId(ids?.productId) || !mongoose.isValidObjectId(ids?.variantId)) throw new AppError('Product changed.', 409);
      const product = await Product.findOne({ _id: ids.productId, tenantId: req.tenantId, isActive: true });
      preparedItems.push(itemCommand(action.items[i], ids, product));
    }
    if (action.targetName && !['quick', 'context'].includes(action.targetName))
      return addToNamedBill(req, counterId, action, context, preparedItems);
  }
  let bill = await targetBill(req, counterId, action, context);
  if (action.kind === 'new_sale') return billResult(bill, 'Naya bill shuru.');
  if (['switch_bill', 'resume'].includes(action.kind)) return billResult(await switchTo(req, bill), `${bill.displayName || 'Bill'} khol diya.`);
  if (!bill && action.kind === 'payment_received') {
    if (!validMinor(action.amountMinor) || action.method === 'upi' && !action.attested)
      throw new AppError('Say the received amount again.', 400);
    const recent = await CounterBill.find({ ...own(req, counterId), status: 'finalized',
      ...(action.settlementBillId ? { _id: action.settlementBillId } : {}),
      finalizedAt: { $gt: new Date(Date.now() - 5 * 60_000) } }).sort({ finalizedAt: -1 }).limit(2);
    if (recent.length !== 1) throw new AppError('Which finalized bill? Open its pending payment.', 409);
    const order = await Order.findOne({ _id: recent[0].orderId, tenantId: req.tenantId });
    const due = Math.round(Number(order?.settlement?.pending || 0) * 100);
    if (!validMinor(due)) throw new AppError('No pending payment on this bill.', 409);
    const paid = Math.min(due, action.amountMinor);
    const result = await callCounter(settleCounterBill, req, { id: String(recent[0]._id), body: {
      actionKey: utteranceId, method: action.method, amount: paid / 100 } });
    return { status: 'applied', order: result.order, orderId: String(result.order._id), billId: String(recent[0]._id),
      message: action.amountMinor > due ? `${money(due)} mile. ${money(action.amountMinor - due)} wapas.` : `${money(paid)} mile.` };
  }
  if (action.kind === 'receipt') {
    const finalized = await CounterBill.findOne({ ...own(req, counterId), status: 'finalized' }).sort({ finalizedAt: -1 });
    const order = finalized?.orderId && await Order.findOne({ _id: finalized.orderId, tenantId: req.tenantId });
    if (!order) throw new AppError('No saved receipt found.', 404);
    return { status: 'applied', downloadPdf: action.downloadPdf === true, order, orderId: String(order._id),
      billId: String(finalized._id), message: 'Raseed taiyar hai.' };
  }
  if (!bill) {
    if (action.kind === 'add_items') bill = (await callCounter(createCounterBill, req, { body: {
      actionKey: utteranceId, displayName: '', counterId } })).bill;
    else throw new AppError('Which bill? Say the customer.', 409);
  }
  if (action.kind === 'add_items' && !bill.active) bill = await switchTo(req, bill);
  if (['finalize', 'payment_received', 'pending_payment'].includes(action.kind)) {
    if (action.fullVoicePayment && (action.amountMinor !== billTotals(bill).grandTotalMinor ||
        !bill.active || !action.confirmedQuestionId))
      throw new AppError('बिल बदल गया। रकम फिर से जाँचें।', 409);
    if (action.kind === 'payment_received' && (!validMinor(action.amountMinor) ||
        !['cash', 'upi'].includes(action.method))) throw new AppError('Say the payment amount again.', 400);
    if (action.kind === 'payment_received' && action.method === 'upi' && !action.attested)
      throw new AppError('Confirm UPI received explicitly.', 400);
    const cash = action.method === 'cash' ? action.amountMinor : 0;
    const upi = action.method === 'upi' ? action.amountMinor : 0;
    const credit = action.kind === 'pending_payment' && action.method === 'credit';
    if (credit && !bill.udharCustomerId) throw new AppError('Choose an Udhar account for this bill first.', 409);
    return checkout(req, bill, utteranceId, cash, upi, credit, action.downloadPdf === true);
  }
  if (['hold', 'cancel_bill'].includes(action.kind)) {
    if (action.kind === 'cancel_bill' && !action.confirmedQuestionId && !action.explicit)
      throw new AppError('Confirm cancel bill first.', 409);
    const changed = await callCounter(changeCounterBill, req, { id: String(bill._id), body: {
      actionKey: utteranceId, version: bill.version, status: action.kind === 'hold' ? 'held' : 'void' } });
    return billResult(changed.bill, action.kind === 'hold' ? 'Bill rok diya.' : 'Bill cancel kiya.');
  }
  const fields = { version: bill.version, actionKey: utteranceId };
  if (action.kind === 'edit_draft') {
    fields.type = 'replace_lines';
    fields.items = await draftItems(req, bill, action.changes);
  } else if (action.kind === 'add_items') {
    fields.type = 'add_items'; fields.items = preparedItems;
  } else if (action.kind === 'get_bill_total') fields.type = 'get_bill_total';
  else if (action.kind === 'undo_last_action') fields.type = 'undo_last_action';
  else if (action.kind === 'clear_draft') {
    if (!action.confirmedQuestionId && !action.explicit) throw new AppError('Confirm clear bill first.', 409);
    fields.type = 'clear_draft';
  }
  else if (action.kind === 'apply_discount') { fields.type = 'apply_discount'; fields.amount = action.amountMinor / 100; }
  else if (action.kind === 'remove_discount') fields.type = 'remove_discount';
  else if (action.kind === 'remove_item' && action.lineId) { fields.type = 'remove_item'; fields.lineId = action.lineId; }
  else if (action.kind === 'set_item_quantity' && action.lineId) {
    const line = bill.lines.find((entry) => entry.lineId === action.lineId);
    fields.type = 'update_item'; fields.lineId = action.lineId;
    fields.item = newQuantity(line, action);
  }
  else if (action.kind === 'add_relative' && action.lineId) {
    const line = bill.lines.find((entry) => entry.lineId === action.lineId);
    if (!line || !Number.isSafeInteger(action.quantity) || action.quantity < 1)
      throw new AppError('Which item? Say it again.', 409);
    fields.type = 'update_item'; fields.lineId = line.lineId;
    fields.item = line.qty ? { qty: line.qty + action.quantity } :
      { quantityBase: line.quantityBase + parseBaseQuantity(String(action.quantity),
        line.view.measurement.dimension === 'mass' ? 'kg' : 'liter',
        line.view.measurement.dimension, line.view.measurement.incrementBase) };
  }
  else if (action.kind === 'replace_item' && action.lineId) {
    const line = bill.lines.find((entry) => entry.lineId === action.lineId);
    if (!line) throw new AppError('Bill item changed.', 409);
    fields.type = 'update_item'; fields.lineId = line.lineId;
    if (line.qty && line.qty !== action.previousQuantity || line.quantityBase &&
        line.quantityBase !== parseBaseQuantity(String(action.previousQuantity), action.unit || 'kg',
          line.view.measurement.dimension, line.view.measurement.incrementBase))
      throw new AppError('Item quantity changed. Say it again.', 409);
    fields.item = line.qty ? { qty: action.quantity } : { quantityBase: parseBaseQuantity(String(action.quantity), action.unit || 'kg',
      line.view.measurement.dimension, line.view.measurement.incrementBase) };
  } else throw new AppError('This voice action is not available yet.', 400);
  const saved = await executeBillingCommand(req, String(bill._id), fields);
  if (action.kind === 'edit_draft')
    return billResult(saved, action.changes.length + ' बदलाव हो गए। कुल ' + money(billTotals(saved).grandTotalMinor));
  const replies = { add_items: 'Jod diya.', add_relative: 'Jod diya.', replace_item: 'Badal diya.',
    set_item_quantity: 'Badal diya.',
    remove_item: 'Hata diya.', undo_last_action: 'Pichhla badlav wapas.', clear_draft: 'Bill saaf kiya.',
    apply_discount: 'Chhoot laga di.', remove_discount: 'Chhoot hata di.' };
  const message = action.kind === 'get_bill_total' ? `${money(billTotals(saved).grandTotalMinor)} hue.` :
    action.kind === 'add_items' && action.readSavedTotal === true ?
      `Jod diya. कुल ${money(billTotals(saved).grandTotalMinor)}.` : replies[action.kind];
  return billResult(saved, message);
}
