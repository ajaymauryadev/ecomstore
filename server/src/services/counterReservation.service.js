import Product from '../models/Product.js';
import StockLedger from '../models/StockLedger.js';
import { AppError } from '../utils/AppError.js';
import { quantityForAmount } from '../utils/measurement.js';

// Product stock is the existing available balance. Draft holds use the same
// conditional update as orders, so other sale paths cannot spend held stock.
export function billReservationLines(lines) {
  return lines.map((line) => {
    let quantity = line.qty || line.actualQuantityBase || line.quantityBase;
    if (!quantity && line.amountMinor) {
      const rate = line.view?.measurement?.rate;
      if (!rate) throw new AppError('Measured bill quote is unavailable.', 409);
      quantity = quantityForAmount({ requestedMinor: line.amountMinor,
        basisQuantityBase: rate.basisQuantityBase,
        rateMinor: rate.offerMinor ?? rate.retailMinor,
        incrementBase: line.view.measurement.incrementBase }).expectedQuantityBase;
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new AppError('Bill quantity is invalid.', 400);
    return { productId: line.productId, variantId: line.variantId, quantity };
  });
}

export async function syncBillReservation({ bill, lines = bill.lines, tenantId, actorId, session }) {
  const before = new Map((bill.reservedLines || []).map((line) => [String(line.variantId), line]));
  const after = new Map(billReservationLines(lines).map((line) => [String(line.variantId), line]));
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  for (const key of keys) {
    const oldLine = before.get(key);
    const newLine = after.get(key);
    if (oldLine && newLine && String(oldLine.productId) !== String(newLine.productId))
      throw new AppError('Bill variant reference changed.', 409);
    const line = newLine || oldLine;
    const delta = (newLine?.quantity || 0) - (oldLine?.quantity || 0);
    if (!delta) continue;
    const product = await Product.findOne({ _id: line.productId, tenantId, 'variants._id': line.variantId })
      .select('variants').session(session);
    const variant = product?.variants.id(line.variantId);
    if (!variant || (delta > 0 && !variant.isActive)) throw new AppError('Bill stock record is unavailable.', 409);
    const balanceBefore = variant.stock;
    const result = await Product.updateOne({ _id: line.productId, tenantId,
      variants: { $elemMatch: { _id: line.variantId, ...(delta > 0 && { isActive: true, stock: { $gte: delta } }) } } },
    { $inc: { 'variants.$[variant].stock': -delta } },
    { arrayFilters: [{ 'variant._id': line.variantId }], session });
    if (result.modifiedCount !== 1) throw new AppError('Insufficient available stock for this bill.', 409);
    await StockLedger.create([{ tenantId, productId: line.productId, variantId: line.variantId,
      movementType: delta > 0 ? 'BILL_RESERVED' : 'BILL_RELEASED', quantityChange: -delta,
      balanceBefore, balanceAfter: balanceBefore - delta, referenceId: bill._id,
      referenceType: 'CounterBill', createdBy: actorId,
      note: delta > 0 ? 'Counter bill stock reserved' : 'Counter bill stock released' }], { session });
  }
  bill.reservedLines = [...after.values()];
}

export async function transferBillReservation({ bill, order, tenantId, actorId, session, movementType }) {
  const held = new Map((bill.reservedLines || []).map((line) => [String(line.variantId), line.quantity]));
  if (!held.size) return false;
  if (held.size !== order.items.length || order.items.some((item) =>
    held.get(String(item.variantId)) !== item.quantity)) throw new AppError('Bill reservation changed. Reload before checkout.', 409);
  for (const item of order.items) {
    const product = await Product.findOne({ _id: item.productId, tenantId, 'variants._id': item.variantId })
      .select('variants').session(session);
    const stock = product?.variants.id(item.variantId)?.stock;
    if (!Number.isSafeInteger(stock)) throw new AppError('Bill stock record is unavailable.', 409);
    await StockLedger.create([{ tenantId, productId: item.productId, variantId: item.variantId,
      movementType, quantityChange: 0, balanceBefore: stock, balanceAfter: stock,
      referenceId: order._id, referenceType: 'Order', createdBy: actorId,
      note: `Counter bill reservation transferred to ${order.orderNumber}` }], { session });
  }
  bill.reservedLines = [];
  return true;
}
