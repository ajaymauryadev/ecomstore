// Disposable, deterministic query-plan fixture. Never reads the application .env.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import Product from '../src/models/Product.js';
import PackingSession from '../src/models/PackingSession.js';
import Order from '../src/models/Order.js';
import Notification from '../src/models/Notification.js';

process.env.MONGOMS_DOWNLOAD_IGNORE_MISSING_HEADER = 'true';
const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
const tenantId = new mongoose.Types.ObjectId();
const otherTenant = new mongoose.Types.ObjectId();
const objectId = () => new mongoose.Types.ObjectId();
const p50 = (xs) => xs[Math.ceil(xs.length * 0.5) - 1];
const p95 = (xs) => xs[Math.ceil(xs.length * 0.95) - 1];
const hasStage = (node, stage) => node && typeof node === 'object' &&
  (node.stage === stage || Object.values(node).some((child) => hasStage(child, stage)));
const measure = async (name, cursor) => {
  const rows = await cursor().toArray();
  const plan = await cursor().explain('executionStats');
  const access = plan.stages?.find((stage) => stage.$cursor)?.$cursor ?? plan;
  const samples = [];
  for (let i = 0; i < 30; i += 1) {
    const start = performance.now();
    await cursor().toArray();
    samples.push(Number((performance.now() - start).toFixed(3)));
  }
  samples.sort((a, b) => a - b);
  return { name, ids: rows.map((row) => String(row._id)),
    nReturned: rows.length,
    keysExamined: access.executionStats.totalKeysExamined,
    docsExamined: access.executionStats.totalDocsExamined,
    blockingSort: Boolean(hasStage(access.queryPlanner.winningPlan, 'SORT') || plan.stages?.some((stage) => stage.$sort)),
    winningPlan: JSON.stringify(access.queryPlanner.winningPlan).match(/"indexName":"([^"]+)/)?.[1] ?? null,
    samplesMs: samples, p50Ms: p50(samples), p95Ms: p95(samples) };
};

try {
  await mongoose.connect(mongo.getUri(), { autoIndex: false });
  const products = Product.collection;
  const packing = PackingSession.collection;
  const orders = Order.collection;
  const notifications = Notification.collection;
  const now = Date.now();
  for (const tenant of [tenantId, otherTenant]) {
    await products.insertMany(Array.from({ length: 5000 }, (_, i) => ({
      tenantId: tenant, name: `Product ${String(i).padStart(5, '0')}${i % 41 === 0 ? ' Café' : ''}`,
      brand: i % 17 === 0 ? 'Acme' : 'Other', tags: [i % 13 === 0 ? 'special' : 'general'],
      isActive: i % 10 !== 0, isOnline: i % 7 !== 0, isFeatured: i % 11 === 0,
      categoryId: objectId(), images: [],
      variants: [{ _id: objectId(), name: '1 kg', isActive: true, stock: i % 5,
        retailPrice: 100 + (i % 301), offerPrice: i % 9 === 0 ? 90 : null,
        purchasePrice: 60, lowStockLimit: 2 }],
      createdAt: new Date(now - i * 1000), updatedAt: new Date(now - i * 1000),
    })));
    await packing.insertMany(Array.from({ length: 10000 }, (_, i) => ({
      tenantId: tenant, orderId: objectId(), staffId: objectId(),
      status: i % 10 === 0 ? 'rejected' : 'completed',
      createdAt: new Date(now - i * 1000),
      completedAt: new Date(now - ((i * 3191) % 10000) * 1000),
    })));
    await orders.insertMany(Array.from({ length: 10000 }, (_, i) => ({
      tenantId: tenant, orderNumber: `${String(tenant)}-${i}`,
      status: i % 4 === 0 ? 'pending' : 'delivered',
      orderType: 'online', pricing: { grandTotal: 100 + (i % 90) },
      createdAt: new Date(now - i * 60000),
      deliveredAt: new Date(now - i * 60000),
    })));
    await notifications.insertMany(Array.from({ length: 10000 }, (_, i) => ({
      tenantId: tenant, userId: i % 4 === 0 ? null : objectId(),
      role: 'admin', type: 'new_order', title: 'Order', isRead: i % 3 === 0,
      createdAt: new Date(now - i * 1000),
    })));
  }
  for (const [key, options] of Product.schema.indexes()) await products.createIndex(key, options);
  for (const [key, options] of Order.schema.indexes()) await orders.createIndex(key, options);
  for (const [key, options] of Notification.schema.indexes()) await notifications.createIndex(key, options);
  for (const [key, options] of PackingSession.schema.indexes()) {
    if (options.name !== 'packing_completed_queue') await packing.createIndex(key, options);
  }
  const catalog = {
    search: () => products.find({ tenantId, $or: [
      { name: /café/i }, { brand: /café/i }, { 'variants.name': /café/i },
    ] }).sort({ updatedAt: -1, _id: 1 }).limit(24),
    price: () => products.aggregate([
      { $match: { tenantId, isActive: true, isOnline: true, variants: { $elemMatch: { isActive: true } } } },
      { $addFields: { _v: { $first: '$variants' } } },
      { $addFields: { _p: { $ifNull: ['$_v.offerPrice', '$_v.retailPrice'] } } },
      { $sort: { _p: 1, _id: 1 } }, { $limit: 24 },
    ]),
    deep: () => products.find({ tenantId, isActive: true }).sort({ name: 1, _id: 1 }).skip(4000).limit(24),
    packing: () => packing.find({ tenantId, status: 'completed' })
      .sort({ completedAt: -1 }).limit(20),
    inventory: () => products.aggregate([
      { $match: { tenantId, isActive: true } }, { $unwind: '$variants' },
      { $match: { 'variants.isActive': true } },
      { $group: { _id: null, totalProducts: { $addToSet: '$_id' },
        totalVariants: { $sum: 1 }, totalStockUnits: { $sum: '$variants.stock' },
        totalStockValue: { $sum: { $multiply: ['$variants.stock', '$variants.purchasePrice'] } } } },
    ]),
    reportSales: () => orders.aggregate([
      { $match: { tenantId, status: 'delivered',
        deliveredAt: { $gte: new Date(now - 2 * 86400000), $lt: new Date(now + 1) } } },
      { $group: { _id: null, revenue: { $sum: '$pricing.grandTotal' }, count: { $sum: 1 } } },
    ]),
    notificationOwner: () => notifications.find({ tenantId,
      $or: [{ userId: new mongoose.Types.ObjectId() }, { userId: null, role: 'admin' }] })
      .sort({ createdAt: -1, _id: -1 }).limit(30),
  };
  const before = [];
  for (const [name, cursor] of Object.entries(catalog)) before.push(await measure(name, cursor));
  const optimizedPrice = () => products.aggregate([
    { $match: { tenantId, isActive: true, isOnline: true, variants: { $elemMatch: { isActive: true } } } },
    { $addFields: { _v: { $first: '$variants' } } },
    { $project: { _p: { $ifNull: ['$_v.offerPrice', '$_v.retailPrice'] } } },
    { $sort: { _p: 1, _id: 1 } }, { $limit: 24 },
    { $lookup: { from: products.collectionName, localField: '_id', foreignField: '_id',
      as: '_product', pipeline: [{ $match: { tenantId } }, { $project: { tenantId: 0 } }] } },
    { $unwind: '$_product' }, { $replaceRoot: { newRoot: '$_product' } },
  ]);
  const priceAfter = await measure('price', optimizedPrice);
  assert.deepEqual(priceAfter.ids, before.find((row) => row.name === 'price').ids);
  const narrowInventory = () => products.aggregate([
    { $match: { tenantId, isActive: true } },
    { $project: { 'variants.isActive': 1, 'variants.stock': 1,
      'variants.purchasePrice': 1 } },
    { $unwind: '$variants' }, { $match: { 'variants.isActive': true } },
    { $group: { _id: null, totalProducts: { $addToSet: '$_id' },
      totalVariants: { $sum: 1 }, totalStockUnits: { $sum: '$variants.stock' },
      totalStockValue: { $sum: { $multiply: ['$variants.stock', '$variants.purchasePrice'] } } } },
  ]);
  const inventoryAfter = await measure('inventory', narrowInventory);
  const [inventoryCandidate] = await narrowInventory().toArray();
  const [inventoryBaseline] = await catalog.inventory().toArray();
  const normalizeInventory = ({ totalProducts, ...totals }) => ({
    ...totals, totalProducts: totalProducts.map(String).sort(),
  });
  assert.deepEqual(normalizeInventory(inventoryCandidate), normalizeInventory(inventoryBaseline));
  const writeBatch = async (offset) => {
    const start = performance.now();
    await packing.insertMany(Array.from({ length: 500 }, (_, i) => ({
      tenantId, orderId: objectId(), status: 'rejected',
      createdAt: new Date(now + (offset + i) * 1000),
      completedAt: new Date(now + (offset + i) * 1000),
    })));
    return Number((performance.now() - start).toFixed(3));
  };
  const concurrentMix = async (offset) => {
    const reads = []; const writes = [];
    await Promise.all(Array.from({ length: 40 }, async (_, i) => {
      const readStart = performance.now();
      const rows = await catalog.packing().toArray();
      reads.push(Number((performance.now() - readStart).toFixed(3)));
      assert.equal(rows.length, 20);
      const writeStart = performance.now();
      await packing.insertOne({ tenantId, orderId: objectId(), status: 'rejected',
        createdAt: new Date(now + (offset + i) * 1000),
        completedAt: new Date(now + (offset + i) * 1000) });
      writes.push(Number((performance.now() - writeStart).toFixed(3)));
    }));
    reads.sort((a, b) => a - b); writes.sort((a, b) => a - b);
    return { readP50Ms: p50(reads), readP95Ms: p95(reads),
      writeP50Ms: p50(writes), writeP95Ms: p95(writes) };
  };
  const writeBeforeMs = [];
  for (let i = 0; i < 5; i += 1) writeBeforeMs.push(await writeBatch(i * 500));
  const concurrentBefore = await concurrentMix(10000);
  const beforeIndexSize = (await mongoose.connection.db.command({ collStats: packing.collectionName })).totalIndexSize;
  await packing.createIndex({ tenantId: 1, completedAt: -1 },
    { name: 'packing_completed_queue', partialFilterExpression: { status: 'completed' } });
  const after = await measure('packing', catalog.packing);
  const writeAfterMs = [];
  for (let i = 0; i < 5; i += 1) writeAfterMs.push(await writeBatch(2500 + i * 500));
  const concurrentAfter = await concurrentMix(20000);
  const afterIndexSize = (await mongoose.connection.db.command({ collStats: packing.collectionName })).totalIndexSize;
  assert.deepEqual(after.ids, before.find((row) => row.name === 'packing').ids);
  const indexUsage = {};
  for (const [name, collection] of Object.entries({ products, orders, packing, notifications })) {
    indexUsage[name] = await collection.aggregate([{ $indexStats: {} }]).toArray();
  }
  const report = { scope: 'Local disposable single-member WiredTiger replica set, warm sequential reads, 5k products and 10k packing sessions per tenant; not hosted p95',
    sampleCount: 30, before, after: [priceAfter, inventoryAfter, after],
    packingWriteBatch500Ms: { before: writeBeforeMs, after: writeAfterMs },
    packingConcurrent40ReadWrite: { before: concurrentBefore, after: concurrentAfter },
    packingIndexBytesAdded: afterIndexSize - beforeIndexSize, indexUsage };
  if (process.argv[2]) await writeFile(process.argv[2], `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await mongoose.disconnect();
  await mongo.stop();
}

