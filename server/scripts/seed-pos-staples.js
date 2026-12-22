/** Tenant-scoped development fixture. Requires an explicit loopback MongoDB URI. */
import 'dotenv/config';
import mongoose from 'mongoose';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Product from '../src/models/Product.js';
import StockLedger from '../src/models/StockLedger.js';
import Store from '../src/models/Store.js';

const mass = (price) => ({
  name: 'Loose', unit: 'kg', retailPrice: price, stock: 100_000_000,
  lowStockLimit: 1_000_000, sku: '',
  measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1_000,
    rate: { basisQuantityBase: 1_000_000, retailMinor: price * 100 } },
});
const pack = (price) => ({ name: '1 piece', unit: 'piece', retailPrice: price, stock: 100, lowStockLimit: 5, sku: '' });

export const POS_STAPLES = Object.freeze([
  ['Jeera', 'जीरा', mass(400)], ['Haldi', 'हल्दी', mass(240)],
  ['Sugar', 'चीनी', mass(45)], ['Besan', 'बेसन', mass(90)],
  ['Rice', 'चावल', mass(60)], ['Atta', 'आटा', mass(35)],
  ['Coriander', 'धनिया', mass(200)], ['Chilli', 'मिर्च', mass(300)],
  ['Milk', 'दूध', pack(30)], ['Biscuit', 'बिस्कुट', pack(10)],
  ['Salt', 'नमक', pack(20)], ['Soap', 'साबुन', pack(35)],
]);

export async function seedPOSStaples({ tenantId, ownerId }) {
  if (!mongoose.isObjectIdOrHexString(tenantId) || !mongoose.isObjectIdOrHexString(ownerId)) {
    throw new Error('A valid tenant ID and owner ID are required.');
  }
  const store = await Store.findOne({ _id: tenantId, ownerId }).select('_id').lean();
  if (!store) throw new Error('The owner does not belong to the selected store.');
  const result = { created: [], skipped: [] };
  for (const [name, alias, template] of POS_STAPLES) {
    const sku = `POS-STAPLE-${name.toUpperCase()}`;
    const existing = await Product.findOne({ tenantId, $or: [{ 'variants.sku': sku }, { name }] }).select('_id').lean();
    if (existing) { result.skipped.push(name); continue; }
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const check = await Product.findOne({ tenantId, $or: [{ 'variants.sku': sku }, { name }] }).session(session).select('_id').lean();
        if (check) { result.skipped.push(name); return; }
        const [product] = await Product.create([{ tenantId, name, aliases: [alias], tags: ['pos-staple-seed'],
          images: [], isOnline: false, variants: [{ ...template, sku }] }], { session });
        const variant = product.variants[0];
        await StockLedger.create([{ tenantId, productId: product._id, variantId: variant._id,
          movementType: 'ADJUSTMENT_ADD', quantityChange: variant.stock, balanceBefore: 0,
          balanceAfter: variant.stock, referenceType: 'StockAdjustment', reason: 'manual_correction',
          note: 'Development POS staple opening stock', createdBy: ownerId,
          ...(variant.measurement && { quantityBasis: { version: 2, dimension: 'mass', baseUnit: 'mg' } }),
        }], { session });
        result.created.push(name);
      });
    } finally { await session.endSession(); }
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [tenantId, ownerId, ...extra] = process.argv.slice(2);
  const allowHostedDevelopment = process.env.POS_SEED_ALLOW_HOSTED_DEVELOPMENT === 'YES_THIS_IS_A_DEVELOPMENT_DATABASE';
  const uri = process.env.POS_SEED_MONGODB_URI || (allowHostedDevelopment ? process.env.MONGODB_URI : '');
  if (!uri || !tenantId || !ownerId || extra.length || process.env.NODE_ENV === 'production') {
    throw new Error('Usage: set POS_SEED_MONGODB_URI to a local replica set, then pass <tenantId> <ownerId>. Hosted development requires POS_SEED_ALLOW_HOSTED_DEVELOPMENT.');
  }
  const parsed = new URL(uri);
  const loopback = parsed.protocol === 'mongodb:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (!loopback && !(allowHostedDevelopment && process.env.NODE_ENV === 'development')) {
    throw new Error('Only loopback or explicitly approved development MongoDB is accepted.');
  }
  try {
    await mongoose.connect(uri);
    console.log(JSON.stringify(await seedPOSStaples({ tenantId, ownerId }), null, 2));
  } finally { await mongoose.disconnect(); }
}
