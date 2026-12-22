import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Order from '../models/Order.js';
import PurchaseEntry from '../models/PurchaseEntry.js';
import Return from '../models/Return.js';
import StockLedger from '../models/StockLedger.js';
import PackingSession from '../models/PackingSession.js';
import { AppError } from '../utils/AppError.js';
import { packageToBase } from '../utils/measurement.js';

export function isDisposableMongoUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith('mongodb://')) return false;
  const authority = uri.slice('mongodb://'.length).split('/')[0].split('@').at(-1);
  return authority.split(',').every((host) => /^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(host));
}

export async function rehearseMeasuredVariant({ tenantId, productId, variantId, proposal, packageContent }) {
  if (![tenantId, productId, variantId].every(mongoose.isValidObjectId)) throw new AppError('Valid tenant, product and variant IDs are required.', 400);
  if (!proposal?.measurement || proposal.measurement.version !== 1 || proposal.isActive !== false || proposal.stock !== 0) {
    throw new AppError('A new measured variant must be explicitly inactive with zero opening stock.', 400);
  }
  const candidate = new Product({ tenantId, name: 'Measurement rehearsal', variants: [proposal] });
  await candidate.validate();
  const product = await Product.findOne({ _id: productId, tenantId }).select('name variants').lean();
  const source = product?.variants.find((variant) => String(variant._id) === String(variantId));
  if (!source) throw new AppError('Legacy source variant not found in this tenant.', 404);
  if (source.measurement) throw new AppError('The source is already a measured variant.', 409);
  const filter = { tenantId, 'items.variantId': variantId };
  const [orders, purchases, returns, stockLedger, packingSessions] = await Promise.all([
    Order.countDocuments(filter), PurchaseEntry.countDocuments(filter), Return.countDocuments(filter),
    StockLedger.countDocuments({ tenantId, variantId }), PackingSession.countDocuments(filter),
  ]);
  const historicalReferences = { orders, purchases, returns, stockLedger, packingSessions };
  return {
    dryRun: true, writes: 0, tenantId: String(tenantId), productId: String(productId),
    legacyVariantId: String(variantId), legacyUnitLabel: source.unit,
    legacyAvailableCount: source.stock, historicalReferences,
    proposedBaseUnit: proposal.measurement.baseUnit,
    oneLegacyPackBase: packageContent == null ? null : packageToBase(1, packageContent),
    mayReinterpretLegacyRecords: false,
    requiresStockReconciliation: source.stock > 0 || Object.values(historicalReferences).some((count) => count > 0),
  };
}
