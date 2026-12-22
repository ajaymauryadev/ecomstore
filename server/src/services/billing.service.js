import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import CounterBill from '../models/CounterBill.js';
import Product from '../models/Product.js';
import { AppError } from '../utils/AppError.js';
import { hasPermission, PERMISSIONS } from '../constants/permissions.js';
import { fromMinorUnits, percentOf, toMinorUnits } from '../utils/money.js';
import { measuredLine, parseBaseQuantity, quantityForAmount, safeBaseInteger } from '../utils/measurement.js';
import { calculateBillTotals, variantSellingPrice } from './pricing.service.js';
import { runInTransaction } from '../utils/transaction.js';
import { syncBillReservation } from './counterReservation.service.js';

const actionKeyValid = (key) => typeof key === 'string' && /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/.test(key);
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const identity = (req) => ({ tenantId: req.tenantId, actorId: req.user._id });
const lineKey = (line) => `${line.productId}:${line.variantId}`;
const plainLine = (line) => line.toObject?.() ?? line;

export function billTotals(bill) {
  const subtotalMinor = bill.lines.reduce((sum, line) => sum + (line.view?.lineMinor || 0), 0);
  if (!Number.isSafeInteger(subtotalMinor)) throw new AppError('Bill subtotal is invalid.', 400);
  const discountMinor = bill.discountMinor || 0;
  if (discountMinor >= subtotalMinor && subtotalMinor) throw new AppError('Overall discount must be less than the POS subtotal.', 400);
  const totals = calculateBillTotals({ subtotalMinor, discountMinor });
  return { subtotalMinor, discountMinor, taxMinor: 0, grandTotalMinor: totals.grandTotalMinor };
}

async function resolveItem(req, item, session) {
  if (!item || typeof item !== 'object') throw new AppError('Invalid bill item.', 400);
  let product;
  let variant;
  if (mongoose.isValidObjectId(item.productId) && mongoose.isValidObjectId(item.variantId)) {
    product = await Product.findOne({ _id: item.productId, tenantId: req.tenantId, isActive: true }).session(session);
    variant = product?.variants.id(item.variantId);
  } else if (typeof item.query === 'string' && item.query.trim() && item.query.length <= 80) {
    const query = item.query.trim().toLocaleLowerCase();
    const products = await Product.find({ tenantId: req.tenantId, isActive: true })
      .select('name brand aliases tags variants').limit(10001).session(session);
    if (products.length > 10000) throw new AppError('Use a product ID for this catalog.', 400);
    const matches = products.flatMap((candidate) => candidate.variants.filter((entry) => entry.isActive &&
      [candidate.name, candidate.brand, ...(candidate.aliases || []), ...(candidate.tags || []), entry.name,
        `${candidate.name} ${entry.name}`, entry.sku, entry.barcode].some((term) =>
        String(term || '').trim().toLocaleLowerCase() === query)).map((entry) => [candidate, entry]));
    if (matches.length !== 1) throw new AppError(matches.length ? 'Choose a specific variant.' : 'Product not found.', matches.length ? 409 : 404);
    [product, variant] = matches[0];
  }
  if (!product || !variant?.isActive) throw new AppError('Product or variant not found.', 404);
  return { product, variant };
}

function requestedQuantity(item, variant) {
  if (variant.measurement) {
    if (item.qty != null || item.price != null) throw new AppError('Loose goods require weight, volume or rupee amount.', 400);
    if (item.amountMinor != null) {
      if (item.quantityBase != null || item.quantity != null) throw new AppError('Choose amount or quantity.', 400);
      return { amountMinor: item.amountMinor,
        ...(item.actualQuantityBase != null && { actualQuantityBase: item.actualQuantityBase, confirmActualMeasurement: item.confirmActualMeasurement }) };
    }
    const quantityBase = item.quantityBase ?? parseBaseQuantity(item.quantity, item.unit,
      variant.measurement.dimension, variant.measurement.incrementBase);
    return { quantityBase: safeBaseInteger(quantityBase, 'quantity') };
  }
  if (item.amountMinor != null || item.quantityBase != null || item.actualQuantityBase != null || item.quantity != null) {
    throw new AppError('Packs require a whole piece or pack count.', 400);
  }
  if (!Number.isSafeInteger(item.qty) || item.qty < 1 || item.qty > 1000) throw new AppError('Pack quantity must be 1 to 1000.', 400);
  return { qty: item.qty };
}

function lineFromItem(req, item, product, variant, lineId, owned = 0) {
  const detail = requestedQuantity(item, variant);
  let rateMinor;
  let lineMinor;
  let stockQuantity;
  if (variant.measurement) {
    const measurement = variant.measurement;
    rateMinor = measurement.rate.offerMinor ?? measurement.rate.retailMinor;
    const basis = measuredLine({ ...variant.toObject(), stock: variant.stock + owned }, detail);
    stockQuantity = basis.quantityBase;
    lineMinor = basis.lineMinor;
  } else {
    const configured = variantSellingPrice(variant);
    const baseMinor = item.price == null ? configured.priceMinor : toMinorUnits(item.price, 'requested price', { allowZero: false });
    if (item.discountPercent != null && (!Number.isFinite(item.discountPercent) || item.discountPercent < 0 || item.discountPercent > 100))
      throw new AppError('Invalid item discount.', 400);
    rateMinor = baseMinor - percentOf(baseMinor, item.discountPercent || 0);
    const savedPercent = item.view?.discountPercent;
    const savedBase = item.view?.basePrice;
    if (savedPercent != null && savedBase != null) {
      const savedBaseMinor = toMinorUnits(savedBase, 'item base price', { allowZero: false });
      if (!Number.isFinite(savedPercent) || savedPercent < 0 || savedPercent > 100 ||
          savedBaseMinor - percentOf(savedBaseMinor, savedPercent) !== rateMinor)
        throw new AppError('Saved item discount changed.', 409);
    }
    if (rateMinor <= 0) throw new AppError('Item discount must leave a positive price.', 400);
    if (rateMinor < configured.priceMinor && !hasPermission(req.user, PERMISSIONS.POS_DISCOUNT))
      throw new AppError('You do not have permission to discount POS items.', 403);
    if (rateMinor > configured.priceMinor && !hasPermission(req.user, PERMISSIONS.POS_PRICE_OVERRIDE))
      throw new AppError('You do not have permission to override POS prices.', 403);
    stockQuantity = detail.qty;
    lineMinor = rateMinor * detail.qty;
  }
  if (!Number.isSafeInteger(lineMinor) || lineMinor <= 0) throw new AppError('Bill line amount is invalid.', 400);
  if (stockQuantity > variant.stock + owned) throw new AppError('Insufficient available stock.', 409);
  const configuredRateMinor = variant.measurement
    ? variant.measurement.rate.offerMinor ?? variant.measurement.rate.retailMinor
    : variantSellingPrice(variant).priceMinor;
  const displayDiscount = item.view?.discountPercent || item.discountPercent || 0;
  const displayBase = item.view?.basePrice ?? item.price ?? fromMinorUnits(configuredRateMinor);
  return { lineId, productId: product._id, variantId: variant._id, ...detail,
    ...(!variant.measurement && { price: fromMinorUnits(rateMinor) }), quotedRateMinor: configuredRateMinor,
    view: { name: product.name, variantName: variant.name, unit: variant.unit,
      mrp: variant.retailPrice, maxStock: variant.stock + owned, lineMinor,
      ...(!variant.measurement && { basePrice: displayBase, discountPercent: displayDiscount }),
      ...(variant.measurement && { measurement: variant.measurement.toObject?.() ?? variant.measurement }) } };
}

export async function buildLines(req, items, session, reservedLines = []) {
  if (!Array.isArray(items) || items.length > 100) throw new AppError('A bill can contain at most 100 lines.', 400);
  const lines = [];
  const used = new Set();
  const stock = new Map();
  const owned = new Map(reservedLines.map((line) => [String(line.variantId), line.quantity]));
  for (const item of items) {
    const { product, variant } = await resolveItem(req, item, session);
    const key = `${product._id}:${variant._id}`;
    if (used.has(key)) throw new AppError('Use one line per variant.', 400);
    used.add(key);
    const lineId = item.lineId || new mongoose.Types.ObjectId().toString();
    if (!actionKeyValid(lineId)) throw new AppError('Invalid line ID.', 400);
    const line = lineFromItem(req, item, product, variant, lineId, owned.get(String(variant._id)) || 0);
    const usedStock = (stock.get(key) || 0) + (line.actualQuantityBase || line.quantityBase || line.qty ||
      quantityForAmount({ requestedMinor: line.amountMinor, basisQuantityBase: variant.measurement.rate.basisQuantityBase,
        rateMinor: line.quotedRateMinor, incrementBase: variant.measurement.incrementBase }).expectedQuantityBase);
    if (usedStock > variant.stock + (owned.get(String(variant._id)) || 0)) throw new AppError('Insufficient available stock.', 409);
    stock.set(key, usedStock);
    lines.push(line);
  }
  return lines;
}

export function editableItem(line) {
  return { lineId: line.lineId, productId: line.productId, variantId: line.variantId,
    ...(line.qty ? { qty: line.qty, price: line.price, view: { basePrice: line.view?.basePrice,
      discountPercent: line.view?.discountPercent } } : line.amountMinor ? {
      amountMinor: line.amountMinor, ...(line.actualQuantityBase && { actualQuantityBase: line.actualQuantityBase, confirmActualMeasurement: true }),
    } : { quantityBase: line.quantityBase }) };
}

// A named voice addition can prepare its specific draft in the same transaction
// as reservation. HTTP callers supply only their bill ID and command.
export async function executeBillingCommand(req, billId, command, prepareBill = null) {
  const { type, version, actionKey } = command || {};
  if (!mongoose.isValidObjectId(billId) || !actionKeyValid(actionKey) || !Number.isSafeInteger(version) || version < 1)
    throw new AppError('Invalid bill action.', 400);
  const allowed = new Set(['add_items', 'update_item', 'remove_item', 'get_bill_total', 'apply_discount', 'remove_discount',
    'undo_last_action', 'clear_draft', 'replace_lines']);
  if (!allowed.has(type)) throw new AppError('Unknown billing command.', 400);
  const commandHash = digest(command);
  return runInTransaction(async (session) => {
    const bill = prepareBill ? await prepareBill(session) :
      await CounterBill.findOne({ ...identity(req), _id: billId }).session(session);
    if (!bill) throw new AppError('Bill not found.', 404);
    if (prepareBill && (type !== 'add_items' || String(bill._id) !== String(billId) ||
        String(bill.tenantId) !== String(req.tenantId) || String(bill.actorId) !== String(req.user._id)))
      throw new AppError('Bill changed. Say the command again.', 409);
    const previous = bill.actions.find((entry) => entry.key === actionKey);
    if (previous) {
      if (previous.hash !== commandHash) throw new AppError('Action key reused with different details.', 409);
      req.skipSavedDataChange = true;
      return bill;
    }
    if (!['open', 'held'].includes(bill.status)) throw new AppError('Bill is closed.', 409);
    if (bill.version !== version) throw new AppError('Bill changed on another device. Reload it.', 409);
    if (type === 'get_bill_total') {
      bill.totals = billTotals(bill);
      req.skipSavedDataChange = true;
      return bill;
    }
    if (type === 'undo_last_action') {
      if (!bill.undo || bill.undo.version !== bill.version) throw new AppError('No eligible draft change to undo.', 409);
      if (bill.undo.discountMinor && !hasPermission(req.user, PERMISSIONS.POS_DISCOUNT))
        throw new AppError('You do not have permission to apply POS discounts.', 403);
      bill.lines = await buildLines(req, bill.undo.lines.map(editableItem), session, bill.reservedLines);
      bill.discountMinor = bill.undo.discountMinor;
      bill.undo = null;
    } else {
      const snapshot = { version: bill.version + 1, lines: bill.lines.map(plainLine), discountMinor: bill.discountMinor || 0 };
      if (type === 'replace_lines') bill.lines = await buildLines(req, command.items, session, bill.reservedLines);
      if (type === 'add_items') {
        if (!Array.isArray(command.items) || !command.items.length) throw new AppError('Add at least one item.', 400);
        const items = bill.lines.map(editableItem);
        for (const item of command.items) {
          const { product, variant } = await resolveItem(req, item, session);
          const existing = items.find((entry) => lineKey(entry) === `${product._id}:${variant._id}`);
          if (existing) {
            if (variant.measurement) {
              const additional = requestedQuantity(item, variant);
              if (existing.actualQuantityBase || additional.actualQuantityBase ||
                  Boolean(existing.amountMinor) !== Boolean(additional.amountMinor))
                throw new AppError('Edit the existing variant to change its pricing unit or actual measurement.', 409);
              if (existing.amountMinor) existing.amountMinor += additional.amountMinor;
              else existing.quantityBase += additional.quantityBase;
            } else {
              if (item.qty == null || existing.price !== fromMinorUnits(variantSellingPrice(variant).priceMinor))
                throw new AppError('Edit the existing variant to change its quantity or pricing unit.', 409);
              existing.qty += item.qty;
            }
          } else items.push({ ...item, productId: product._id, variantId: variant._id });
        }
        bill.lines = await buildLines(req, items, session, bill.reservedLines);
      }
      if (type === 'update_item') {
        const items = bill.lines.map(editableItem);
        const index = items.findIndex((entry) => entry.lineId === command.lineId);
        if (index < 0) throw new AppError('Bill line not found.', 404);
        items[index] = { ...command.item, lineId: command.lineId,
          productId: items[index].productId, variantId: items[index].variantId };
        bill.lines = await buildLines(req, items, session, bill.reservedLines);
      }
      if (type === 'remove_item') {
        if (!bill.lines.some((line) => line.lineId === command.lineId)) throw new AppError('Bill line not found.', 404);
        bill.lines = bill.lines.filter((line) => line.lineId !== command.lineId);
      }
      if (type === 'clear_draft') { bill.lines = []; bill.discountMinor = 0; }
      if (type === 'apply_discount') {
        if (!hasPermission(req.user, PERMISSIONS.POS_DISCOUNT)) throw new AppError('You do not have permission to apply POS discounts.', 403);
        bill.discountMinor = toMinorUnits(command.amount, 'overall discount');
      }
      if (type === 'remove_discount') bill.discountMinor = 0;
      bill.undo = snapshot;
    }
    bill.totals = billTotals(bill);
    await syncBillReservation({ bill, tenantId: req.tenantId, actorId: req.user._id, session });
    bill.version += 1;
    bill.actions.push({ key: actionKey, hash: commandHash, version: bill.version });
    await bill.save({ session });
    return bill;
  }, { req, tenantId: req.tenantId });
}
