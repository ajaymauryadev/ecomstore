import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../src/models/User.js';
import CustomerProfile from '../src/models/CustomerProfile.js';

const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
try {
  await mongoose.connect(mongo.getUri());
  await Promise.all([User.init(), CustomerProfile.init()]);
  const storeId = new mongoose.Types.ObjectId();
  const user = await User.create({ name: 'Fixture Customer', phone: '9876543299',
    password: 'Benchmark-Password-123', role: 'customer', tenantId: storeId });
  const profile = await CustomerProfile.create({ userId: user._id, storeId });
  const sample = async (read) => {
    const start = performance.now();
    await read();
    return Number((performance.now() - start).toFixed(3));
  };
  const before = () => User.findById(user._id).select('savedAddresses favoriteProductIds').lean();
  const after = () => CustomerProfile.findOne({ userId: user._id, storeId })
    .select('savedAddresses favoriteProductIds').lean();
  await before(); await after();
  const baselineMs = [], profileMs = [];
  for (let i = 0; i < 30; i++) {
    if (i % 2) { profileMs.push(await sample(after)); baselineMs.push(await sample(before)); }
    else { baselineMs.push(await sample(before)); profileMs.push(await sample(after)); }
  }
  const stats = (samples) => {
    const sorted = [...samples].sort((a, b) => a - b);
    return { samples, n: samples.length, p50: sorted[14], p95: sorted[28] };
  };
  process.stdout.write(`${JSON.stringify({ fixture: 'one local MongoDB replica, one customer, warm cache, alternating reads',
    baselineUserRead: stats(baselineMs), storeProfileRead: stats(profileMs),
    correctness: { sameUserId: String(user._id) === String(profile.userId), sameStoreId: String(storeId) === String(profile.storeId) },
    limitation: 'Query microbenchmark only; no end-to-end improvement claim.' }, null, 2)}\n`);
} finally {
  await mongoose.disconnect();
  await mongo.stop();
}
