import mongoose from 'mongoose';
import User from '../src/models/User.js';

const args = process.argv.slice(2);
const emailIndex = args.indexOf('--email');
const email = emailIndex >= 0 ? args[emailIndex + 1]?.trim().toLowerCase() : null;
const apply = args.includes('--apply');
const allowRemote = args.includes('--allow-remote');
const validArgs = args.every((arg, index) =>
  arg === '--apply' || arg === '--allow-remote' || arg === '--email' ||
  (index === emailIndex + 1 && Boolean(email)));

if (!validArgs || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  throw new Error('Usage: node scripts/create-super-admin.js --email address [--apply] [--allow-remote]');
}

const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('Set MONGODB_URI explicitly to the intended database.');
const host = new URL(uri).hostname.toLowerCase();
if (apply && !allowRemote && !['localhost', '127.0.0.1', '::1'].includes(host)) {
  throw new Error('Remote database writes require --allow-remote after target review.');
}
if (apply && process.env.CONFIRM_SUPER_ADMIN_CREATE !== email) {
  throw new Error('Set CONFIRM_SUPER_ADMIN_CREATE to the exact email before applying.');
}
const password = process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD;
delete process.env.SUPER_ADMIN_BOOTSTRAP_PASSWORD;
if (apply && (!password || password.length < 10)) {
  throw new Error('SUPER_ADMIN_BOOTSTRAP_PASSWORD must be at least 10 characters.');
}

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
  const existing = await User.findOne({ email }).select('_id role');
  if (existing) {
    throw new Error('Email already exists. No account or role was changed.');
  }
  if (!apply) {
    process.stdout.write(`Dry run: ${email} is available. No account was created.\n`);
  } else {
    const user = await User.create({ name: 'Super Admin', email, password, role: 'super_admin',
      tenantId: null, isActive: true });
    process.stdout.write(`Created super admin ${user.email} (${user.id}).\n`);
  }
} finally {
  await mongoose.disconnect();
}
