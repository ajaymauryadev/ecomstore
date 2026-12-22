import Product from '../models/Product.js';
import CounterBill from '../models/CounterBill.js';
import { AppError } from '../utils/AppError.js';
import { amountForQuantity, parseBaseQuantity, quantityForAmount } from '../utils/measurement.js';
import { variantSellingPrice } from './pricing.service.js';
import { runInTransaction } from '../utils/transaction.js';
import { createHash } from 'node:crypto';
import { syncBillReservation } from './counterReservation.service.js';

import { cleanName, normalizeCommand, parseRetailCommand } from './retailCommand.parser.js';
export { normalizeCommand, parseRetailCommand } from './retailCommand.parser.js';

const productTerms = (product, variant) => [product.name, product.brand, ...(product.tags || []), ...(product.aliases || []), variant.name,
  `${product.name} ${variant.name}`, variant.sku, variant.barcode].filter(Boolean).map(cleanName);
export function resolveRetailItem(item, products) {
  const needle = cleanName(item.productText);
  const exact = products.flatMap((product) => (product.variants || []).filter((variant) => variant.isActive &&
    productTerms(product, variant).includes(needle) && (!item.variantPriceMinor ||
      (!variant.measurement && variantSellingPrice(variant).priceMinor === item.variantPriceMinor)))
    .map((variant) => ({ product, variant })));
  return exact;
}
function editDistance(left, right) {
  if (Math.abs(left.length - right.length) > 2) return 3;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let col = 1; col <= right.length; col += 1) current[col] = Math.min(
      current[col - 1] + 1, previous[col] + 1,
      previous[col - 1] + (left[row - 1] === right[col - 1] ? 0 : 1));
    previous = current;
  }
  return previous[right.length];
}
function suggestions(item, products) {
  const needle = cleanName(item.productText);
  if (needle.length < 3 || needle.length > 40) return [];
  return products.flatMap((product) => (product.variants || []).filter((variant) => variant.isActive &&
    productTerms(product, variant).some((term) => term.length >= 4 && term.length <= 40 &&
      term[0] === needle[0] && editDistance(needle, term) <= 2))
    .map((variant) => ({ product: product.name, variant: variant.name, variantId: String(variant._id) }))).slice(0, 5);
}
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const own = (req) => ({ tenantId: req.tenantId, actorId: req.user._id });
const billView = (product, variant, lineMinor) => ({ name: product.name, variantName: variant.name, unit: variant.unit,
  mrp: variant.retailPrice, maxStock: variant.stock, lineMinor,
  ...(variant.measurement && { measurement: variant.measurement }) });

export async function dispatchRetailCommand(req) {
  const { text, commandId, contextBillId, contextVersion } = req.body;
  if (typeof text !== 'string' || !text.trim() || text.length > 500 || typeof commandId !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(commandId)) throw new AppError('Invalid text command.', 400);
  const plan = parseRetailCommand(text);
  if (plan.intent === 'clarify') return { status: 'clarify', message: plan.reason };
  const actionHash = digest([text, contextBillId, contextVersion]);
  const priorBills = await CounterBill.find({ ...own(req), 'actions.key': commandId }).limit(3);
  if (priorBills.length) {
    if (priorBills.some((entry) => entry.actions.find((action) => action.key === commandId)?.hash !== actionHash))
      throw new AppError('Command ID reused with different text or context.', 409);
    const targetName = plan.target === 'quick' ? '' : plan.target === 'context' ?
      priorBills.find((entry) => String(entry._id) === contextBillId)?.displayName : plan.target;
    const prior = priorBills.find((entry) => normalizeCommand(entry.displayName) === normalizeCommand(targetName)) || priorBills[0];
    req.skipSavedDataChange = true;
    return prior.status === 'finalized' || prior.status === 'void'
      ? { status: 'replayed', message: 'Command was already applied. Review the saved order or closed bill.', billId: prior._id }
      : { status: 'replayed', message: 'Command was already applied to this bill.', bill: prior };
  }
  const bills = await CounterBill.find({ ...own(req), status: { $in: ['open','held'] } }).sort({ updatedAt: -1 }).limit(100);
  const choose = (target) => {
    if (target === 'context') return bills.find((bill) => String(bill._id) === contextBillId) || null;
    const matches = bills.filter((bill) => normalizeCommand(bill.displayName) === normalizeCommand(target === 'quick' ? '' : target));
    return matches.length === 1 ? matches[0] : matches.length > 1 ? 'ambiguous' : null;
  };
  if (plan.intent === 'lookup') {
    const products = await Product.find({ tenantId: req.tenantId, isActive: true }).select('name brand tags aliases variants').limit(10001).lean();
    if (products.length > 10000) return { status: 'clarify', message: 'Catalog is too large for text resolution. Use product search.' };
    const matches = resolveRetailItem({ productText: plan.productText }, products);
    return matches.length === 1 ? { status: 'lookup', product: matches[0].product.name, variant: matches[0].variant.name,
      stock: matches[0].variant.stock, rateMinor: matches[0].variant.measurement
        ? matches[0].variant.measurement.rate.offerMinor ?? matches[0].variant.measurement.rate.retailMinor
        : variantSellingPrice(matches[0].variant).priceMinor }
      : { status: 'clarify', message: matches.length ? 'Choose a specific variant.' : 'Product not found.',
        candidates: (matches.length ? matches.slice(0, 5).map(({ product, variant }) => ({ product: product.name, variant: variant.name }))
          : suggestions({ productText: plan.productText }, products)) };
  }
  const bill = choose(plan.target);
  if (bill === 'ambiguous') return { status: 'clarify', message: 'Multiple open bills share that name. Choose the bill tab.' };
  if (plan.target === 'context' && !bill) return { status: 'clarify', message: 'Choose an open bill first.' };
  if (plan.intent === 'quote') return bill ? { status: 'review', message: 'Review payment and finalize using checkout.', bill } :
    { status: 'clarify', message: 'Named open bill not found.' };
  if (plan.intent === 'resume' && !bill) return { status: 'clarify', message: 'Named open bill not found.' };
  if (plan.intent === 'hold' && !bill) return { status: 'clarify', message: 'Choose the bill to hold.' };
  const heldBill = plan.holdContext ? choose('context') : null;
  if (plan.holdContext && (!heldBill || heldBill === 'ambiguous' || String(heldBill._id) === String(bill?._id)))
    return { status: 'clarify', message: 'Choose the named bill to hold before adding to Quick Sale.' };
  let newLines = [];
  if (plan.intent === 'add') {
    const products = await Product.find({ tenantId: req.tenantId, isActive: true }).select('name brand tags aliases variants').limit(10001).lean();
    if (products.length > 10000) return { status: 'clarify', message: 'Catalog is too large for text resolution. Use product search.' };
    for (const item of plan.items) {
      const matches = resolveRetailItem(item, products);
      if (matches.length !== 1) return { status: 'clarify', message: matches.length ? `Choose a variant for ${item.productText}.` :
        `Product ${item.productText} not found.`, candidates: matches.length ? matches.slice(0, 5).map(({ product, variant }) =>
        ({ product: product.name, variant: variant.name, variantId: String(variant._id) })) : suggestions(item, products) };
      const { product, variant } = matches[0];
      let detail;
      try {
        if (item.kind === 'count' && !variant.measurement) {
          if (!Number.isSafeInteger(item.quantity) || item.quantity > 1000 || variant.stock < item.quantity) throw new Error('Quantity unavailable.');
          detail = { qty: item.quantity, price: variantSellingPrice(variant).priceMinor / 100 };
        } else if (item.kind === 'measured' && variant.measurement?.dimension === item.dimension) {
          const quantityBase = parseBaseQuantity(String(item.quantity), item.unit, item.dimension, variant.measurement.incrementBase);
          if (variant.stock < quantityBase) throw new Error('Quantity unavailable.');
          detail = { quantityBase };
        } else if (item.kind === 'amount' && variant.measurement) {
          const estimated = quantityForAmount({ requestedMinor: item.amountMinor, basisQuantityBase: variant.measurement.rate.basisQuantityBase,
            rateMinor: variant.measurement.rate.offerMinor ?? variant.measurement.rate.retailMinor, incrementBase: variant.measurement.incrementBase });
          if (variant.stock < estimated.expectedQuantityBase) throw new Error('Quantity unavailable.');
          detail = { amountMinor: item.amountMinor };
        } else throw new Error('Unit does not match this variant.');
      } catch (error) { return { status: 'clarify', message: error.message }; }
      const lineMinor = detail.amountMinor ?? (detail.quantityBase ? amountForQuantity({ quantityBase: detail.quantityBase,
        basisQuantityBase: variant.measurement.rate.basisQuantityBase,
        rateMinor: variant.measurement.rate.offerMinor ?? variant.measurement.rate.retailMinor,
        incrementBase: variant.measurement.incrementBase }) : Math.round(detail.price * 100) * detail.qty);
      newLines.push({ lineId: `cmd-${commandId}-${newLines.length}`, productId: product._id, variantId: variant._id,
        ...detail, view: billView(product, variant, lineMinor) });
    }
  }
  const targetName = plan.target === 'quick' ? '' : plan.target === 'context' ? bill.displayName : plan.target;
  const result = await runInTransaction(async (session) => {
    let current = bill && await CounterBill.findOne({ ...own(req), _id: bill._id }).session(session);
    if (!current && plan.intent === 'add') {
      current = await CounterBill.findOne({ ...own(req), createKey: commandId }).session(session);
      if (!current) [current] = await CounterBill.create([{ ...own(req), createKey: commandId, displayName: targetName }], { session });
    }
    if (!current) throw new AppError('Bill no longer exists.', 409);
    const prior = current.actions.find((action) => action.key === commandId);
    if (prior) {
      if (prior.hash !== actionHash) throw new AppError('Command ID reused with different text or context.', 409);
      req.skipSavedDataChange = true;
      return current;
    }
    if (plan.target === 'context' && current.version !== contextVersion) throw new AppError('Selected bill changed. Reload and choose it again.', 409);
    if (current.version !== (bill?.version ?? 1)) throw new AppError('Bill changed. Reload before retrying.', 409);
    if (plan.intent === 'hold') current.status = 'held';
    if (plan.intent === 'resume') current.status = 'open';
    if (plan.intent === 'add') {
      const latestProducts = await Product.find({ tenantId: req.tenantId,
        _id: { $in: newLines.map((line) => line.productId) }, isActive: true }).session(session);
      const latest = new Map(latestProducts.map((product) => [String(product._id), product]));
      const requested = new Map();
      for (const line of newLines) {
        const variant = latest.get(String(line.productId))?.variants.id(line.variantId);
        if (!variant?.isActive) throw new AppError('Product changed. Resolve the command again.', 409);
        const rate = variant.measurement ? variant.measurement.rate.offerMinor ?? variant.measurement.rate.retailMinor
          : variantSellingPrice(variant).priceMinor;
        const priorRate = line.view.measurement ?
          line.view.measurement.rate.offerMinor ?? line.view.measurement.rate.retailMinor : Math.round(line.price * 100);
        if (rate !== priorRate) throw new AppError('Price changed. Review the item before adding.', 409);
        const key = `${line.productId}:${line.variantId}`;
        requested.set(key, (requested.get(key) || 0) + (line.quantityBase || line.qty));
        const owned = current.reservedLines?.find((entry) => String(entry.variantId) === String(line.variantId))?.quantity || 0;
        if (requested.get(key) > variant.stock + owned) throw new AppError('Insufficient available stock.', 409);
      }
      if (plan.holdContext) {
        const held = await CounterBill.findOne({ ...own(req), _id: heldBill._id }).session(session);
        if (!held || held.version !== contextVersion) throw new AppError('Selected bill changed. Reload before retrying.', 409);
        held.status = 'held';
        held.version += 1;
        held.actions.push({ key: commandId, hash: actionHash, version: held.version });
        await held.save({ session });
      }
      for (const line of newLines) {
        const existing = current.lines.find((entry) => String(entry.variantId) === String(line.variantId));
        if (existing) {
          if (!line.qty || !existing.qty) throw new AppError('Choose one measured line per variant and edit its amount manually.', 409);
          if (existing.price !== line.price) throw new AppError('Price changed. Review the bill before adding.', 409);
          const owned = current.reservedLines?.find((entry) => String(entry.variantId) === String(line.variantId))?.quantity || 0;
          if (existing.qty + line.qty > 1000 || existing.qty + line.qty > line.view.maxStock + owned)
            throw new AppError('Insufficient current stock.', 409);
          existing.qty += line.qty;
          existing.view.lineMinor = Math.round(existing.price * 100) * existing.qty;
          existing.view.maxStock = line.view.maxStock;
        } else current.lines.push(line);
      }
      if (current.lines.length > 100) throw new AppError('Bill line limit reached.', 400);
      current.status = 'open';
      await syncBillReservation({ bill: current, tenantId: req.tenantId, actorId: req.user._id, session });
    }
    current.version += 1;
    current.actions.push({ key: commandId, hash: actionHash, version: current.version });
    await current.save({ session });
    return current;
  }, { req, tenantId: req.tenantId });
  return { status: plan.intent === 'hold' ? 'held' : plan.intent === 'resume' ? 'resumed' : 'added', bill: result, count: newLines.length };
}
