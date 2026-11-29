// Disposable local replica set only; never loads .env or accepts a database URI.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const output = process.argv[2];
assert.ok(output, 'Supply a raw evidence output path.');
const root = await mkdtemp(path.join(tmpdir(), 'phase4-sync-'));
let mongo, server;
try {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  Object.assign(process.env, { NODE_ENV: 'test', MONGODB_URI: mongo.getUri(), SMART_KIRANA_UPLOADS_ROOT: root,
    JWT_ACCESS_SECRET: randomBytes(32).toString('hex'), JWT_REFRESH_SECRET: randomBytes(32).toString('hex'), COOKIE_SECRET: randomBytes(32).toString('hex') });
  await mongoose.connect(mongo.getUri(), { maxPoolSize: 10 });
  const { app } = await import('../src/app.js');
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
  const { Store, User, Category, Product, Notification, SyncRevision } = mongoose.models;
  const tenantId = new mongoose.Types.ObjectId(), ownerId = new mongoose.Types.ObjectId();
  await Store.create({ _id: tenantId, ownerId, name: 'Sync fixture', slug: 'phase4-sync', subscription: { isActive: true, expiresAt: new Date(Date.now() + 86400000) } });
  await User.collection.insertOne({ _id: ownerId, tenantId, name: 'Fixture owner', role: 'store_owner', isActive: true, tokenVersion: 0 });
  const { generateTokens } = await import('../src/utils/jwt.js');
  const token = generateTokens(await User.findById(ownerId).select('+tokenVersion')).accessToken;
  const product = await Product.create({ tenantId, name: 'Fixture rice', variants: [{ name: 'Pack', unit: 'piece', stock: 10, retailPrice: 100 }] });
  const notices = await Notification.create(Array.from({ length: 11 }, () => ({ tenantId, userId: ownerId, role: 'admin', type: 'new_order', title: 'Fixture notice' })));
  const { settleRevisionWrites } = await import('../src/middleware/savedDataSync.js');
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const samples = { category: [], product: [], inbox: [] };
  const call = async (url, method, body) => {
    const started = performance.now();
    const response = await fetch(origin + '/api/v1' + url, { method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
    const json = await response.json();
    assert.ok([200, 201].includes(response.status), JSON.stringify(json));
    const ms = performance.now() - started;
    await settleRevisionWrites();
    return { ms, status: response.status };
  };
  for (let i = 0; i < 11; i++) {
    const rows = [
      await call('/categories', 'POST', { name: 'Fixture ' + i }),
      await call('/products/' + product._id, 'PUT', { name: 'Fixture rice ' + i }),
      await call('/notifications/' + notices[i]._id + '/read', 'PATCH'),
    ];
    if (i) Object.keys(samples).forEach((key, index) => samples[key].push(rows[index]));
  }
  assert.equal(await Category.countDocuments({ tenantId }), 11);
  assert.equal(await Notification.countDocuments({ tenantId, isRead: true }), 11);
  const finalProduct = await Product.findById(product._id);
  assert.equal(finalProduct.name, 'Fixture rice 10');
  assert.equal(finalProduct.variants[0].stock, 10);
  const revisions = await SyncRevision.find().lean();
  const stats = Object.fromEntries(Object.entries(samples).map(([key, rows]) => {
    const sorted = rows.map(row => row.ms).sort((a, b) => a - b);
    return [key, { n: sorted.length, p50: sorted[Math.ceil(sorted.length * .5) - 1], p95: sorted[Math.ceil(sorted.length * .95) - 1] }];
  }));
  await writeFile(path.resolve(output), JSON.stringify({ conditions: { node: process.version, mongo: (await mongoose.connection.db.admin().serverInfo()).version, pool: 10, members: 1, storageEngine: 'wiredTiger', network: 'loopback', warmupPerRoute: 1, samplesPerRoute: 10, sequential: true }, samples, stats,
    invariants: { categories: 11, readNotices: 11, productStock: 10, finalName: finalProduct.name }, revisions }, null, 2));
} finally {
  if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  await mongoose.disconnect();
  await mongo?.stop();
  // mkdtemp-created disposable fixture root only.
  assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep));
  await rm(root, { recursive: true, force: true });
}
