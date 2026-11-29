// Paired identical collections in a disposable MongoDB only. Never loads .env.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import StockLedger from '../src/models/StockLedger.js';

const output = process.argv[2];
assert.ok(output, 'Supply a raw evidence output path.');
const mongo = await MongoMemoryServer.create();
const tenantId = new mongoose.Types.ObjectId(), foreignId = new mongoose.Types.ObjectId();
const productId = new mongoose.Types.ObjectId(), foreignProduct = new mongoose.Types.ObjectId();
const variants = Array.from({ length: 20 }, () => new mongoose.Types.ObjectId());
const now = Date.UTC(2026, 10, 29);
const percentile = (samples, p) => [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * p) - 1];
const stats = samples => ({ n: samples.length, p50Ms: percentile(samples, .5), p95Ms: percentile(samples, .95) });
const hasSort = plan => plan && typeof plan === 'object' && (plan.stage === 'SORT' || Object.values(plan).some(hasSort));
const row = (tenantId, productId, i, offset = 0) => ({
  _id: new mongoose.Types.ObjectId(), tenantId, productId, variantId: variants[i % 20],
  movementType: 'ADJUSTMENT_ADD', quantityChange: 1, balanceBefore: i, balanceAfter: i + 1,
  createdAt: new Date(now + offset - ((i * 7919) % 20000) * 1000),
  updatedAt: new Date(now), referenceType: 'StockAdjustment', note: 'Disposable stock history', createdBy: tenantId,
});
try {
  await mongoose.connect(mongo.getUri(), { autoIndex: false, maxPoolSize: 10 });
  const before = mongoose.connection.db.collection('phase7_ledger_before');
  const after = mongoose.connection.db.collection('phase7_ledger_after');
  const documents = [tenantId, foreignId].flatMap(tenant => [
    ...Array.from({ length: 20000 }, (_, i) => row(tenant, productId, i)),
    ...Array.from({ length: 1000 }, (_, i) => row(tenant, foreignProduct, i)),
  ]);
  for (const collection of [before, after]) {
    await collection.insertMany(documents);
    for (const [key, options] of StockLedger.schema.indexes()) {
      if (options.name !== 'stock_ledger_product_history') await collection.createIndex(key, options);
    }
  }
  const bytesBefore = (await mongoose.connection.db.command({ collStats: after.collectionName })).totalIndexSize;
  const buildStart = performance.now();
  await after.createIndex({ tenantId: 1, productId: 1, createdAt: -1 }, { name: 'stock_ledger_product_history' });
  const indexBuildMs = performance.now() - buildStart;
  const indexBytesAdded = (await mongoose.connection.db.command({ collStats: after.collectionName })).totalIndexSize - bytesBefore;
  const filters = { first: { tenantId, productId }, deep: { tenantId, productId }, variant: { tenantId, productId, variantId: variants[3] },
    date: { tenantId, productId, createdAt: { $gte: new Date(now - 1000000) } }, empty: { tenantId, productId: new mongoose.Types.ObjectId() } };
  const measure = async (collection, name, filter) => {
    const hint = collection.collectionName === after.collectionName && ['first', 'deep', 'empty'].includes(name);
    const cursor = () => {
      const query = collection.find(filter).sort({ createdAt: -1 }).skip(name === 'deep' ? 15000 : 0).limit(20);
      return hint ? query.hint('stock_ledger_product_history') : query;
    };
    await cursor().toArray(); await cursor().toArray();
    const rows = await cursor().toArray();
    const explain = await cursor().explain('executionStats');
    const samples = [];
    for (let i = 0; i < 30; i++) { const start = performance.now(); await cursor().toArray(); samples.push(performance.now() - start); }
    return { hint: hint ? 'stock_ledger_product_history' : null, ids: rows.map(row => String(row._id)), total: await collection.countDocuments(filter), samples,
      ...stats(samples), keysExamined: explain.executionStats.totalKeysExamined, docsExamined: explain.executionStats.totalDocsExamined,
      blockingSort: Boolean(hasSort(explain.queryPlanner.winningPlan)), winningPlan: explain.queryPlanner.winningPlan };
  };
  const reads = {};
  for (const [name, filter] of Object.entries(filters)) {
    reads[name] = { before: await measure(before, name, filter), after: await measure(after, name, filter) };
    assert.deepEqual(reads[name].before.ids, reads[name].after.ids);
    assert.equal(reads[name].before.total, reads[name].after.total);
  }
  const batches = Array.from({ length: 5 }, (_, batch) => Array.from({ length: 100 }, (_, i) => row(tenantId, productId, batch * 100 + i, 86400000)));
  const writes = {};
  for (const [name, collection] of [['before', before], ['after', after]]) {
    const samples = [];
    for (const batch of batches) { const start = performance.now(); await collection.insertMany(batch); samples.push(performance.now() - start); }
    writes[name] = { samples, ...stats(samples) };
  }
  const mixedDocuments = Array.from({ length: 20 }, (_, i) => row(tenantId, productId, i, 2 * 86400000));
  const mixed = {};
  for (const [name, collection] of [['before', before], ['after', after]]) {
    const readSamples = [], writeSamples = [];
    await Promise.all(mixedDocuments.map(async document => {
      let start = performance.now();
      const query = collection.find({ tenantId, productId }).sort({ createdAt: -1 }).limit(20);
      const rows = await (name === 'after' ? query.hint('stock_ledger_product_history') : query).toArray();
      readSamples.push(performance.now() - start);
      assert.ok(rows.every(row => String(row.tenantId) === String(tenantId)));
      start = performance.now(); await collection.insertOne(document); writeSamples.push(performance.now() - start);
    }));
    mixed[name] = { readSamples, writeSamples, reads: stats(readSamples), writes: stats(writeSamples) };
  }
  assert.equal(await before.countDocuments(), await after.countDocuments());
  await writeFile(output, JSON.stringify({ conditions: { node: process.version, mongo: (await mongoose.connection.db.admin().serverInfo()).version,
    pool: 10, engine: 'wiredTiger', tenants: 2, rowsPerTenant: 21000, targetProductHistory: 20000, variantsPerProduct: 20,
    queryWarmups: 2, querySamples: 30, protocol: 'identical documents/indexes in paired collections; candidate adds one index; same process/DB; sequential warm reads' },
    indexBuildMs, indexBytesAdded, reads, writes, mixed, invariants: { samePageIdsAndCounts: true, finalRowsPerCollection: await before.countDocuments(), tenantScopedMixedReads: true } }, null, 2));
} finally { await mongoose.disconnect(); await mongo.stop(); }
