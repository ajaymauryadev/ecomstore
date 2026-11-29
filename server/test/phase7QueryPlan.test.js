import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, expect, test } from 'vitest';

process.env.MONGOMS_DOWNLOAD_IGNORE_MISSING_HEADER = 'true';
let mongo, StockLedger;
beforeAll(async () => {
  // The backend suite uses one fork; another file may already have compiled it.
  StockLedger = mongoose.models.StockLedger ?? (await import('../src/models/StockLedger.js')).default;
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri(), { autoIndex: false });
});

test('the product-wide ledger index removes sorting while preserving pages, variants, counts and tenant scope', async () => {
  const declaration = StockLedger.schema.indexes().find(([, options]) => options.name === 'stock_ledger_product_history');
  expect(declaration).toBeDefined();
  const tenantId = new mongoose.Types.ObjectId(), otherTenant = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const variants = Array.from({ length: 10 }, () => new mongoose.Types.ObjectId());
  const collection = mongoose.connection.db.collection(StockLedger.collection.name);
  const now = Date.UTC(2026, 10, 29);
  await collection.insertMany([tenantId, otherTenant].flatMap(tenant => Array.from({ length: 1000 }, (_, i) => ({
    tenantId: tenant, productId, variantId: variants[i % 10], createdAt: new Date(now - ((i * 97) % 1000) * 1000),
    movementType: i % 2 ? 'ORDER_SOLD' : 'ADJUSTMENT_ADD', quantityChange: i % 2 ? -1 : 1,
  }))));
  for (const [key, options] of StockLedger.schema.indexes()) {
    if (options.name !== declaration[1].name) await collection.createIndex(key, options);
  }
  const cases = [
    { filter: { tenantId, productId }, skip: 0 },
    { filter: { tenantId, productId }, skip: 800 },
    { filter: { tenantId, productId, variantId: variants[3] }, skip: 20 },
    { filter: { tenantId, productId, movementType: 'ADJUSTMENT_ADD' }, skip: 20 },
    { filter: { tenantId, productId: new mongoose.Types.ObjectId() }, skip: 0 },
    { filter: { tenantId, productId }, skip: 1100 },
  ];
  const query = ({ filter, skip }) => collection.find(filter).sort({ createdAt: -1 }).skip(skip).limit(20);
  const before = await Promise.all(cases.map(async item => ({ rows: await query(item).toArray(), count: await collection.countDocuments(item.filter) })));
  const indexNamesBefore = (await collection.listIndexes().toArray()).map(index => index.name);
  await collection.createIndex(...declaration);
  for (let i = 0; i < cases.length; i++) {
    const rows = await query(cases[i]).toArray();
    expect(rows).toEqual(before[i].rows);
    expect(await collection.countDocuments(cases[i].filter)).toBe(before[i].count);
    expect(rows.every(row => String(row.tenantId) === String(tenantId))).toBe(true);
  }
  expect((await collection.listIndexes().toArray()).map(index => index.name)).toEqual(expect.arrayContaining(indexNamesBefore));
  const plan = await query(cases[0]).explain('executionStats');
  expect(plan.executionStats.totalKeysExamined).toBeLessThanOrEqual(20);
  expect(plan.executionStats.totalDocsExamined).toBeLessThanOrEqual(20);
  expect(JSON.stringify(plan.queryPlanner.winningPlan)).not.toContain('"stage":"SORT"');
  const variantPlan = await query(cases[2]).explain('executionStats');
  expect(variantPlan.executionStats.totalKeysExamined).toBeLessThanOrEqual(40);
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

test('completed packing queue uses tenant-scoped index without changing page or count', async () => {
  const tenantId = new mongoose.Types.ObjectId();
  const otherTenant = new mongoose.Types.ObjectId();
  const collection = mongoose.connection.db.collection('packingsessions');
  const now = Date.now();
  await collection.insertMany(Array.from({ length: 600 }, (_, i) => ({
    tenantId: i < 300 ? tenantId : otherTenant,
    orderId: new mongoose.Types.ObjectId(),
    status: i % 5 === 0 ? 'rejected' : 'completed',
    createdAt: new Date(now - i * 1000),
    completedAt: new Date(now - ((i * 73) % 600) * 1000),
  })));
  const filter = { tenantId, status: 'completed' };
  const query = () => collection.find(filter).sort({ completedAt: -1 }).skip(80).limit(20);
  const before = await query().toArray();
  const total = await collection.countDocuments(filter);
  const oldIndex = await collection.createIndex({ tenantId: 1, status: 1, createdAt: -1 });
  const index = await collection.createIndex(
    { tenantId: 1, completedAt: -1 },
    { name: 'packing_completed_queue', partialFilterExpression: { status: 'completed' } }
  );
  const after = await query().toArray();
  const explain = await query().explain('executionStats');
  expect(index).toBe('packing_completed_queue');
  expect((await collection.listIndexes().toArray()).map(({ name }) => name)).toContain(oldIndex);
  expect(after.map(({ _id }) => String(_id))).toEqual(before.map(({ _id }) => String(_id)));
  expect(await collection.countDocuments(filter)).toBe(total);
  expect(after.every((row) => String(row.tenantId) === String(tenantId))).toBe(true);
  expect(explain.executionStats.totalDocsExamined).toBeLessThanOrEqual(100);
  expect(JSON.stringify(explain.queryPlanner.winningPlan)).not.toContain('"stage":"SORT"');
});
