import { afterAll, beforeAll, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

let mongo;
let Store, Product, StockLedger, POS_STAPLES, seedPOSStaples, fixPOSStapleUnits;
const tenantId = new mongoose.Types.ObjectId();
const ownerId = new mongoose.Types.ObjectId();
const otherTenantId = new mongoose.Types.ObjectId();

beforeAll(async () => {
  for (const name of ['Store', 'Product', 'StockLedger', 'CounterBill']) {
    if (mongoose.models[name]) mongoose.deleteModel(name);
  }
  ({ POS_STAPLES, seedPOSStaples } = await import('../scripts/seed-pos-staples.js'));
  ({ fixPOSStapleUnits } = await import('../scripts/fix-pos-staple-units.js'));
  Store = mongoose.model('Store');
  Product = mongoose.model('Product');
  StockLedger = mongoose.model('StockLedger');
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri());
  await Store.create({ _id: tenantId, ownerId, name: 'POS fixture', slug: 'pos-staple-fixture' });
  await Store.create({ _id: otherTenantId, ownerId: new mongoose.Types.ObjectId(), name: 'Other fixture', slug: 'other-pos-staple-fixture' });
}, 120_000);
afterAll(async () => { await mongoose.disconnect(); await mongo?.stop(); }, 120_000);

test('creates every image-free staple with a matching opening stock ledger and remains idempotent', async () => {
  const first = await seedPOSStaples({ tenantId, ownerId });
  const second = await seedPOSStaples({ tenantId, ownerId });
  expect(first.created).toHaveLength(POS_STAPLES.length);
  expect(second.created).toHaveLength(0);
  expect(second.skipped).toHaveLength(POS_STAPLES.length);
  const products = await Product.find({ tenantId });
  const entries = await StockLedger.find({ tenantId });
  expect(products).toHaveLength(12);
  expect(entries).toHaveLength(12);
  for (const product of products) {
    expect(product.images).toHaveLength(0);
    expect(product.isOnline).toBe(false);
    const variant = product.variants[0];
    const entry = entries.find((row) => String(row.variantId) === String(variant._id));
    expect(entry.quantityChange).toBe(variant.stock);
    expect(entry.balanceAfter).toBe(variant.stock);
    expect(entry.quantityBasis?.baseUnit).toBe(variant.measurement ? 'mg' : undefined);
    if (variant.measurement) {
      expect(variant.measurement.rate.basisQuantityBase).toBe(1_000_000);
      expect(variant.measurement.incrementBase).toBe(1_000);
      expect(variant.stock).toBe(100_000_000);
    }
  }
  expect(await Product.countDocuments({ tenantId: otherTenantId })).toBe(0);
});

test('rejects a store/owner mismatch before writing', async () => {
  await expect(seedPOSStaples({ tenantId: otherTenantId, ownerId })).rejects.toThrow('owner does not belong');
  expect(await Product.countDocuments({ tenantId: otherTenantId })).toBe(0);
});

test('corrects only untouched legacy mass fixtures and records the stock adjustment', async () => {
  const legacyStore = await Store.create({ ownerId, name: 'Legacy POS fixture', slug: 'legacy-pos-staple-fixture' });
  const legacy = await Product.create({ tenantId: legacyStore._id, name: 'Jeera', tags: ['pos-staple-seed'], images: [], variants: [{
    name: 'Loose', unit: 'kg', retailPrice: 400, stock: 100_000_000_000, lowStockLimit: 1_000_000_000,
    measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1_000_000,
      rate: { basisQuantityBase: 1_000_000_000, retailMinor: 40_000 } },
  }] });
  await StockLedger.create({ tenantId: legacyStore._id, productId: legacy._id, variantId: legacy.variants[0]._id,
    movementType: 'ADJUSTMENT_ADD', quantityChange: 100_000_000_000, balanceBefore: 0,
    balanceAfter: 100_000_000_000, quantityBasis: { version: 2, dimension: 'mass', baseUnit: 'mg' },
    referenceType: 'StockAdjustment', reason: 'manual_correction', note: 'Development POS staple opening stock', createdBy: ownerId });
  expect((await fixPOSStapleUnits({ tenantId: legacyStore._id, ownerId })).corrected).toEqual(['Jeera']);
  expect((await fixPOSStapleUnits({ tenantId: legacyStore._id, ownerId })).corrected).toEqual([]);
  const current = await Product.findById(legacy._id);
  expect(current.variants[0].stock).toBe(100_000_000);
  expect(current.variants[0].measurement.rate.basisQuantityBase).toBe(1_000_000);
  const ledger = await StockLedger.find({ tenantId: legacyStore._id, productId: legacy._id }).sort({ createdAt: 1 });
  expect(ledger).toHaveLength(2);
  expect(ledger[1].balanceBefore + ledger[1].quantityChange).toBe(ledger[1].balanceAfter);
  expect(ledger[1].balanceAfter).toBe(100_000_000);
});
