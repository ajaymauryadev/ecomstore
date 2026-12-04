import mongoose from 'mongoose';
import { customerIdentityDryRun } from '../src/services/customerIdentityDryRun.service.js';

if (process.argv.length !== 2) throw new Error('Usage: node scripts/customer-identity-dry-run.js');
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required; no database is selected by default.');
try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
  const report = await customerIdentityDryRun();
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.ambiguous.length || report.missingStore.length) process.exitCode = 2;
} finally {
  await mongoose.disconnect();
}
