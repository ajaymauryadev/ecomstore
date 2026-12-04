// Disposable, multi-store replica-set POS workload. No application .env or external URI.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { performance, monitorEventLoopDelay } from 'node:perf_hooks';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

process.env.MONGOMS_DOWNLOAD_IGNORE_MISSING_HEADER = 'true';
const root = await mkdtemp(path.join(tmpdir(), 'phase12-pos-'));
let mongo;
try {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  Object.assign(process.env, { NODE_ENV: 'test', MONGODB_URI: mongo.getUri(), SMART_KIRANA_UPLOADS_ROOT: root,
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'), JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
    COOKIE_SECRET: randomBytes(32).toString('hex') });
  await mongoose.connect(mongo.getUri(), { maxPoolSize: 10, monitorCommands: true });
  const { app } = await import('../src/app.js');
  const { default: Store } = await import('../src/models/Store.js');
  const { default: User } = await import('../src/models/User.js');
  const { default: Product } = await import('../src/models/Product.js');
  const { default: RefreshToken } = await import('../src/models/RefreshToken.js');
  const { default: Order } = await import('../src/models/Order.js');
  const { default: StockLedger } = await import('../src/models/StockLedger.js');
  const { generateTokens, hashToken, getTokenExpiry, verifyRefreshToken } = await import('../src/utils/jwt.js');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const tenantId = new mongoose.Types.ObjectId(), ownerId = new mongoose.Types.ObjectId();
  const otherTenant = new mongoose.Types.ObjectId(), otherOwner = new mongoose.Types.ObjectId();
  await Store.create([
    { _id: tenantId, ownerId, name: 'Measured store', slug: 'phase12-pos', subscription: { isActive: true, expiresAt: new Date(Date.now() + 86400000) } },
    { _id: otherTenant, ownerId: otherOwner, name: 'Other measured store', slug: 'phase12-other', subscription: { isActive: true, expiresAt: new Date(Date.now() + 86400000) } },
  ]);
  await User.collection.insertMany([
    { _id: ownerId, tenantId, name: 'Measured owner', role: 'store_owner', isActive: true, tokenVersion: 0 },
    { _id: otherOwner, tenantId: otherTenant, name: 'Other owner', role: 'store_owner', isActive: true, tokenVersion: 0 },
  ]);
  const tokens = generateTokens(await User.findById(ownerId).select('+tokenVersion'));
  await RefreshToken.create({ userId: ownerId, token: hashToken(tokens.refreshToken),
    expiresAt: getTokenExpiry(tokens.refreshToken), sessionId: verifyRefreshToken(tokens.refreshToken).sessionId });
  const products = [];
  for (let i = 0; i < 12; i++) {
    products.push(await Product.create({ tenantId, name: `Product ${i}`, variants: [
      { name: 'Pack', unit: 'piece', stock: 100, retailPrice: 100 + i, purchasePrice: 50 },
    ] }));
    await Product.create({ tenantId: otherTenant, name: `Other ${i}`, variants: [
      { name: 'Pack', unit: 'piece', stock: 100, retailPrice: 100 + i, purchasePrice: 50 },
    ] });
  }
  const items = products.map(product => ({ productId: String(product._id), variantId: String(product.variants[0]._id), qty: 1 }));
  let commands = 0;
  let failures = 0;
  const client = mongoose.connection.getClient();
  client.on('commandStarted', event => { if (event.commandName !== 'hello') commands++; });
  client.on('commandFailed', () => { failures++; });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const samples = [];
    const lag = monitorEventLoopDelay({ resolution: 10 });
    lag.enable();
    const cpuStart = process.cpuUsage();
    const memoryBefore = process.memoryUsage();
    for (let i = 0; i < 10; i++) {
      commands = 0;
      const started = performance.now();
      const response = await fetch(origin + '/api/v1/pos/order', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokens.accessToken}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify({ items, paymentMethod: 'counter' }),
      });
      const bytes = Buffer.byteLength(await response.text());
      assert.equal(response.status, 201);
      samples.push({ ms: Number((performance.now() - started).toFixed(3)), commands, status: response.status, bytes });
    }
    lag.disable();
    const cpu = process.cpuUsage(cpuStart);
    assert.equal(await Order.countDocuments({ tenantId }), 10);
    assert.equal(await Order.countDocuments({ tenantId: otherTenant }), 0);
    assert.equal(await StockLedger.countDocuments({ tenantId }), 120);
    assert.equal(await Product.countDocuments({ tenantId, 'variants.stock': 90 }), 12);
    const sorted = samples.map(row => row.ms).sort((a, b) => a - b);
    const at = p => sorted[Math.ceil(sorted.length * p) - 1];
    const report = { node: process.version, mongo: (await mongoose.connection.db.admin().serverInfo()).version,
      fixture: { tenants: 2, productsPerTenant: 12, itemsPerBill: 12, bills: 10, pool: 10 },
      samples, p50Ms: at(.5), p95Ms: at(.95), p99Ms: at(.99),
      throughputPerSecond: Number((10000 / samples.reduce((sum, row) => sum + row.ms, 0)).toFixed(2)),
      dbFailures: failures, memoryBefore, memoryAfter: process.memoryUsage(),
      cpuMs: (cpu.user + cpu.system) / 1000, eventLoopLagP99Ms: lag.percentile(99) / 1e6,
      invariants: { orders: 10, otherTenantOrders: 0, ledgerRows: 120, stockPerProduct: 90 } };
    const customerId = new mongoose.Types.ObjectId();
    await User.collection.insertOne({ _id: customerId, tenantId, name: 'Measured buyer', phone: '9876543210',
      role: 'customer', isActive: true, tokenVersion: 0 });
    const customerTokens = generateTokens(await User.findById(customerId).select('+tokenVersion'));
    await RefreshToken.create({ userId: customerId, token: hashToken(customerTokens.refreshToken),
      expiresAt: getTokenExpiry(customerTokens.refreshToken), sessionId: verifyRefreshToken(customerTokens.refreshToken).sessionId });
    const checkoutSamples = [];
    for (let i = 0; i < 10; i++) {
      commands = 0;
      const started = performance.now();
      const response = await fetch(origin + '/api/v1/storefront/phase12-pos/orders', {
        method: 'POST', headers: { Authorization: `Bearer ${customerTokens.accessToken}`,
          'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
        body: JSON.stringify({ orderType: 'self_pickup', paymentMethod: 'cash_on_pickup',
          customerInfo: { name: 'Measured buyer', phone: '9876543210' },
          items: [{ productId: String(products[0]._id), variantId: String(products[0].variants[0]._id), quantity: 1 }] }),
      });
      const bytes = Buffer.byteLength(await response.text());
      assert.equal(response.status, 201);
      checkoutSamples.push({ ms: Number((performance.now() - started).toFixed(3)), commands, status: response.status, bytes });
    }
    const checkoutSorted = checkoutSamples.map(row => row.ms).sort((a, b) => a - b);
    report.checkout = { samples: checkoutSamples, p50Ms: checkoutSorted[4], p95Ms: checkoutSorted[9],
      p99Ms: checkoutSorted[9], errorCount: 0,
      invariants: { customerOrders: await Order.countDocuments({ tenantId, customerId }),
        remainingStock: (await Product.findById(products[0]._id)).variants[0].stock } };
    assert.equal(report.checkout.invariants.customerOrders, 10);
    assert.equal(report.checkout.invariants.remainingStock, 80);
    if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report));
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
} finally {
  await mongoose.disconnect();
  await mongo?.stop();
  await rm(root, { recursive: true, force: true });
}
