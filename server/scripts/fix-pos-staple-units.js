/** Corrects only the initial POS staple mass fixtures from the earlier seed revision. */
import 'dotenv/config';
import mongoose from 'mongoose';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Store from '../src/models/Store.js';
import Product from '../src/models/Product.js';
import StockLedger from '../src/models/StockLedger.js';
import CounterBill from '../src/models/CounterBill.js';

export async function fixPOSStapleUnits({ tenantId, ownerId }) {
  const store = await Store.findOne({ _id: tenantId, ownerId }).select('_id').lean();
  if (!store) throw new Error('The owner does not belong to the selected store.');
  const corrected = [];
  const products = await Product.find({ tenantId, tags: 'pos-staple-seed' }).select('_id name variants').lean();
  for (const candidate of products) {
    if (candidate.variants[0]?.measurement?.rate?.basisQuantityBase !== 1_000_000_000) continue;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        const product = await Product.findOne({ _id: candidate._id, tenantId, tags: 'pos-staple-seed' }).session(session);
        const variant = product?.variants[0];
        if (!variant || variant.measurement?.rate?.basisQuantityBase !== 1_000_000_000) return;
        const before = variant.stock;
        const entries = await StockLedger.find({ tenantId, productId: product._id, variantId: variant._id }).session(session).lean();
        const heldLine = await CounterBill.exists({ tenantId, 'lines.variantId': variant._id }).session(session);
        if (heldLine || entries.length !== 1 || entries[0].note !== 'Development POS staple opening stock' ||
            entries[0].balanceAfter !== before || before !== 100_000_000_000) {
          throw new Error(`${product.name}: stock or draft changed; manual review required.`);
        }
        variant.stock = 100_000_000;
        variant.lowStockLimit = 1_000_000;
        variant.measurement.incrementBase = 1_000;
        variant.measurement.rate.basisQuantityBase = 1_000_000;
        await product.save({ session });
        await StockLedger.create([{ tenantId, productId: product._id, variantId: variant._id,
          movementType: 'ADJUSTMENT_REMOVE', quantityChange: variant.stock - before,
          balanceBefore: before, balanceAfter: variant.stock,
          quantityBasis: { version: 2, dimension: 'mass', baseUnit: 'mg' },
          referenceType: 'StockAdjustment', reason: 'manual_correction',
          note: 'Correct POS staple seed mass scale', createdBy: ownerId,
        }], { session });
        corrected.push(product.name);
      });
    } finally { await session.endSession(); }
  }
  return { corrected };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [tenantId, ownerId, ...extra] = process.argv.slice(2);
  if (process.env.NODE_ENV !== 'development' || process.env.POS_SEED_ALLOW_HOSTED_DEVELOPMENT !== 'YES_THIS_IS_A_DEVELOPMENT_DATABASE' ||
      !tenantId || !ownerId || extra.length) throw new Error('Explicit development database authorization and tenant/owner IDs are required.');
  try {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log(JSON.stringify(await fixPOSStapleUnits({ tenantId, ownerId }), null, 2));
  } finally { await mongoose.disconnect(); }
}
