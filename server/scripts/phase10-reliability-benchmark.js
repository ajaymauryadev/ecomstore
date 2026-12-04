// Disposable replica-set workload. Never loads .env or accepts a database URI.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
const [source = 'src', output = '../docs/performance/phase10/timing-after.json'] = process.argv.slice(2);
const root = await mkdtemp(path.join(tmpdir(), 'phase10-timing-'));
let mongo, server;
try {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  Object.assign(process.env, { NODE_ENV: 'test', MONGODB_URI: mongo.getUri(), SMART_KIRANA_UPLOADS_ROOT: root,
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'), JWT_REFRESH_SECRET: randomBytes(32).toString('hex'), COOKIE_SECRET: randomBytes(32).toString('hex') });
  await mongoose.connect(mongo.getUri(), { maxPoolSize: 10 });
  const sourceRoot = path.resolve(source);
  const load = name => import(pathToFileURL(path.join(sourceRoot, name)).href);
  const { app } = await load('app.js');
  await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  const { Store, User, Product, Order, StockLedger } = mongoose.models;
  const tenantId = new mongoose.Types.ObjectId(), ownerId = new mongoose.Types.ObjectId();
  await Store.create({ _id: tenantId, ownerId, name: 'Phase 10 timing', slug: 'phase10-timing', subscription: { isActive: true, expiresAt: new Date(Date.now() + 86400000) } });
  await User.collection.insertOne({ _id: ownerId, tenantId, name: 'Disposable owner', role: 'store_owner', isActive: true, tokenVersion: 0 });
  const { generateTokens, hashToken, getTokenExpiry, verifyRefreshToken } = await load('utils/jwt.js');
  const tokens = generateTokens(await User.findById(ownerId).select('+tokenVersion'));
  await mongoose.models.RefreshToken.create({ userId: ownerId, token: hashToken(tokens.refreshToken),
    expiresAt: getTokenExpiry(tokens.refreshToken), sessionId: verifyRefreshToken(tokens.refreshToken).sessionId });
  const token = tokens.accessToken;
  const product = await Product.create({ tenantId, name: 'Measured rice', variants: [{ name: 'Pack', unit: 'piece', stock: 200, retailPrice: 100, purchasePrice: 60 }] });
  const variant = product.variants[0];
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const body = { items: [{ productId: String(product._id), variantId: String(variant._id), qty: 1 }], paymentMethod: 'counter' };
  const call = async key => {
    const started = performance.now();
    const response = await fetch(origin + '/api/v1/pos/order', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(body) });
    const json = await response.json();
    assert.ok([200, 201].includes(response.status), JSON.stringify(json));
    return { ms: performance.now() - started, status: response.status, id: json.data.order._id };
  };
  await call(randomUUID());
  const writes = [], replays = [];
  for (let i = 0; i < 10; i++) { const key = randomUUID(); const first = await call(key); writes.push(first); const second = await call(key); assert.equal(second.id, first.id); replays.push(second); }
  const concurrent = await Promise.all(Array.from({ length: 5 }, () => call(randomUUID())));
  const duplicateKey = randomUUID();
  const duplicates = await Promise.all(Array.from({ length: 5 }, () => call(duplicateKey)));
  assert.equal(new Set(duplicates.map(r => r.id)).size, 1);
  await (await load('middleware/savedDataSync.js')).settleRevisionWrites();
  const otherTenantId = new mongoose.Types.ObjectId(), otherOwnerId = new mongoose.Types.ObjectId();
  await Store.create({ _id: otherTenantId, ownerId: otherOwnerId, name: 'Other timing store', slug: 'other-timing',
    subscription: { isActive: true, expiresAt: new Date(Date.now() + 86400000) } });
  await User.collection.insertOne({ _id: otherOwnerId, tenantId: otherTenantId, name: 'Other disposable owner',
    role: 'store_owner', isActive: true, tokenVersion: 0 });
  const otherTokens = generateTokens(await User.findById(otherOwnerId).select('+tokenVersion'));
  await mongoose.models.RefreshToken.create({ userId: otherOwnerId, token: hashToken(otherTokens.refreshToken),
    expiresAt: getTokenExpiry(otherTokens.refreshToken), sessionId: verifyRefreshToken(otherTokens.refreshToken).sessionId });
  const SyncRevision = mongoose.models.SyncRevision;
  const platformBeforeCoupons = (await SyncRevision.findById('platform'))?.revision ?? 0;
  const couponCrossTenant = await Promise.all(Array.from({ length: 10 }, async (_, index) => {
    const started = performance.now();
    const response = await fetch(origin + '/api/v1/coupons', { method: 'POST', headers: {
      Authorization: 'Bearer ' + (index % 2 ? otherTokens.accessToken : token), 'Content-Type': 'application/json',
    }, body: JSON.stringify({ code: `TIMER${index}`, type: 'flat', value: 1 }) });
    const json = await response.json();
    assert.equal(response.status, 201, JSON.stringify(json));
    return { ms: performance.now() - started, tenant: index % 2 ? 'B' : 'A', status: response.status };
  }));
  await (await load('middleware/savedDataSync.js')).settleRevisionWrites();
  const platformCouponDelta = ((await SyncRevision.findById('platform'))?.revision ?? 0) - platformBeforeCoupons;
  assert.equal(await mongoose.models.Coupon.countDocuments({ tenantId }), 5);
  assert.equal(await mongoose.models.Coupon.countDocuments({ tenantId: otherTenantId }), 5);
  assert.equal((await SyncRevision.findById(`tenant:${tenantId}`)).versions.get('Coupon'), 5);
  assert.equal((await SyncRevision.findById(`tenant:${otherTenantId}`)).versions.get('Coupon'), 5);
  const ledger = await StockLedger.find({ tenantId }).sort({ balanceBefore: -1 }).lean();
  assert.equal(await Order.countDocuments({ tenantId }), 17);
  assert.equal(ledger.length, 17);
  assert.equal((await Product.findById(product._id)).variants.id(variant._id).stock, 183);
  for (let i = 0; i < ledger.length; i++) { assert.equal(ledger[i].balanceBefore, 200-i); assert.equal(ledger[i].balanceAfter, 199-i); }
  const stats = samples => { const sorted = samples.map(x => x.ms).sort((a,b) => a-b); return { n: sorted.length, p50: sorted[Math.ceil(sorted.length*.5)-1], p95: sorted[Math.ceil(sorted.length*.95)-1] }; };
  await writeFile(path.resolve(output), JSON.stringify({ conditions: { node: process.version, mongo: (await mongoose.connection.db.admin().serverInfo()).version, pool: 10, replicaSetMembers: 1, network: 'loopback', fixtureStock: 200, warmup: 1 }, writes, replays, concurrent, duplicates, couponCrossTenant, stats: { writes: stats(writes), replays: stats(replays), concurrent: stats(concurrent), duplicates: stats(duplicates), couponCrossTenant: stats(couponCrossTenant) }, invariants: { orders: 17, stock: 183, ledgerRows: 17, ledgerChain: true, oneOrderPerKey: true, couponsByTenant: [5, 5], couponRevisionByTenant: [5, 5], platformCouponDelta } }, null, 2));
} finally {
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await mongoose.disconnect();
  await mongo?.stop();
  await rm(root, { recursive: true, force: true });
}
