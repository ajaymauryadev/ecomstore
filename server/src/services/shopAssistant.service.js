import Product from '../models/Product.js';
import UdharCustomer from '../models/UdharCustomer.js';
import CounterBill from '../models/CounterBill.js';
import Order from '../models/Order.js';
import { AppError } from '../utils/AppError.js';
import { hasPermission, PERMISSIONS } from '../constants/permissions.js';
import { escapeRegex } from '../utils/query.js';

const requireAccess = (user, permission) => {
  if (!hasPermission(user, permission)) throw new AppError('You do not have permission to perform this action.', 403);
};

// This resolver never posts financial or stock changes. The client must use the
// ordinary permission-checked business endpoint after showing a full draft.
export async function resolveShopCommand(req) {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text || text.length > 240) throw new AppError('Enter a command of at most 240 characters.', 400);

  const repayment = text.match(/^(.+?)\s+(?:ne|ने)\s+(\d+(?:\.\d{1,2})?)\s+(?:rupaye?\s+)?(?:udhar|उधार)\s+(?:ke\s+)?(?:diye|दिए|jama|जमा)(?:\s+.*)?$/i);
  if (repayment) {
    requireAccess(req.user, PERMISSIONS.ACCOUNTING_VIEW);
    const name = repayment[1].trim();
    const amount = Number(repayment[2]);
    if (!Number.isSafeInteger(Math.round(amount * 100)) || amount <= 0)
      throw new AppError('Invalid repayment amount.', 400);
    const customers = await UdharCustomer.find({ tenantId: req.tenantId,
      name: new RegExp(`^${escapeRegex(name)}$`, 'i'),
      $or: [{ isActive: true }, { balance: { $gt: 0 } }],
    }).select('name phone balance').limit(11).lean();
    if (customers.length !== 1) return { type: 'clarify', message: customers.length ? 'Choose the exact Udhar account.' : 'No matching Udhar account.',
      candidates: customers.slice(0, 10), intent: 'repayment', amount };
    return { type: 'draft', intent: 'repayment', customer: customers[0], amount,
      message: 'Repayment of existing debt. This is not a new sale.' };
  }

  const expense = text.match(/^(?:aaj\s+|आज\s+)?(?:bijli|बिजली|electricity)\s+(?:ka|का)\s+(\d+(?:\.\d{1,2})?)$/i);
  if (expense) {
    requireAccess(req.user, PERMISSIONS.ACCOUNTING_VIEW);
    const amount = Number(expense[1]);
    if (!Number.isSafeInteger(Math.round(amount * 100)) || amount <= 0)
      throw new AppError('Invalid expense amount.', 400);
    return { type: 'draft', intent: 'expense', category: 'electricity', amount,
      message: 'Confirm the actual payment method before recording this expense.' };
  }

  const purchase = text.match(/^(\d+(?:\.\d{1,3})?)\s*(kg|kilo|किलो|g|gram|ग्राम|l|litre|लीटर|ml|piece|packet)\s+(.+?)\s+(?:aayi|aaya|आई|आया|received)$/i);
  if (purchase) {
    requireAccess(req.user, PERMISSIONS.PURCHASES_VIEW);
    return { type: 'draft', intent: 'purchase', quantity: Number(purchase[1]), unit: purchase[2], product: purchase[3].trim(),
      message: 'Select the exact variant and enter supplier, actual cost, and payment on the purchase form.' };
  }

  const bill = text.match(/^(.+?)\s+(?:ka|का)\s+(?:kitna|कितना)(?:\s+(?:hai|है))?\??$/i);
  if (bill) {
    requireAccess(req.user, PERMISSIONS.POS_ACCESS);
    const name = bill[1].trim();
    const matches = await CounterBill.find({ tenantId: req.tenantId, actorId: req.user._id,
      displayName: new RegExp(`^${escapeRegex(name)}$`, 'i'), status: { $in: ['open', 'held'] } })
      .select('displayName lines status version').limit(11).lean();
    if (matches.length !== 1) return { type: 'clarify', intent: 'bill',
      message: matches.length ? 'Choose the exact open bill in POS.' : 'No matching open bill for this cashier.' };
    return { type: 'lookup', intent: 'bill', bill: matches[0] };
  }

  if (/^(?:pending\s+orders|बाकी\s+ऑर्डर)(?:\s+(?:kitne|कितने))?\??$/i.test(text)) {
    requireAccess(req.user, PERMISSIONS.ORDERS_VIEW);
    const count = await Order.countDocuments({ tenantId: req.tenantId,
      status: { $in: ['pending', 'payment_pending', 'payment_submitted', 'payment_verified', 'accepted', 'packing', 'packed'] } });
    return { type: 'lookup', intent: 'pending_orders', count };
  }

  const lookup = text.match(/^(.+?)\s+(?:ka\s+)?(?:bhaav|भाव|price|rate|stock|स्टॉक)(?:\s+(?:kya|क्या|hai|है))?\??$/i);
  if (lookup) {
    requireAccess(req.user, PERMISSIONS.PRODUCTS_VIEW);
    const term = lookup[1].trim();
    const products = await Product.find({ tenantId: req.tenantId, isActive: true,
      $or: [{ name: new RegExp(`^${escapeRegex(term)}$`, 'i') },
        { aliases: new RegExp(`^${escapeRegex(term)}$`, 'i') }],
    }).select('name variants').limit(11).lean();
    const variants = products.flatMap((product) => (product.variants || []).filter((variant) => variant.isActive)
      .map((variant) => ({ productId: product._id, product: product.name, variantId: variant._id,
        variant: variant.name, stock: variant.stock, dimension: variant.measurement?.dimension || 'count',
        baseUnit: variant.measurement?.baseUnit || 'piece',
        price: variant.measurement ? { rateMinor: variant.measurement.rate?.retailMinor,
          basisQuantityBase: variant.measurement.rate?.basisQuantityBase } : { retailPrice: variant.retailPrice } })));
    return variants.length ? { type: 'lookup', intent: 'product', variants: variants.slice(0, 20) }
      : { type: 'clarify', message: 'No exact product found. Search the catalog to select a variant.' };
  }

  return { type: 'clarify', message: 'Command not understood. Use the manual page or name a product, amount, and action.' };
}
