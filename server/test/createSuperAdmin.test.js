import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const User = mongoose.models.User ?? (await import('../src/models/User.js')).default;

const script = fileURLToPath(new URL('../scripts/create-super-admin.js', import.meta.url));
const email = 'bootstrap@example.test';
const password = 'SyntheticPass123!';
let mongo;
let uri;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  uri = mongo.getUri();
  await mongoose.connect(uri);
  await User.init();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

const run = (args, env = {}) => spawnSync(process.execPath, [script, '--email', email, ...args], {
  env: { ...process.env, MONGODB_URI: uri, ...env }, encoding: 'utf8', timeout: 15000,
});

test('dry run is read only; apply creates a hashed tenantless admin and cannot overwrite it', async () => {
  const dry = run([]);
  expect(dry.status).toBe(0);
  expect(await User.countDocuments({ email })).toBe(0);

  const unconfirmed = run(['--apply'], { SUPER_ADMIN_BOOTSTRAP_PASSWORD: password });
  expect(unconfirmed.status).not.toBe(0);
  expect(await User.countDocuments({ email })).toBe(0);

  const applied = run(['--apply'], {
    SUPER_ADMIN_BOOTSTRAP_PASSWORD: password, CONFIRM_SUPER_ADMIN_CREATE: email,
  });
  expect(applied.status).toBe(0);
  expect(applied.stdout).not.toContain(password);
  const user = await User.findOne({ email }).select('+password');
  expect(user).toMatchObject({ role: 'super_admin', tenantId: null, isActive: true });
  expect(user.password).not.toBe(password);
  expect(await user.comparePassword(password)).toBe(true);

  const duplicate = run(['--apply'], {
    SUPER_ADMIN_BOOTSTRAP_PASSWORD: 'AnotherSyntheticPass123!', CONFIRM_SUPER_ADMIN_CREATE: email,
  });
  expect(duplicate.status).not.toBe(0);
  expect(await User.countDocuments({ email })).toBe(1);
  expect(await (await User.findOne({ email }).select('+password')).comparePassword(password)).toBe(true);
});
