import mongoose from 'mongoose';
import { backfillOrganizations } from '../src/services/organizationBackfill.service.js';

const args = new Set(process.argv.slice(2));
if ([...args].some((arg) => !['--dry-run', '--apply'].includes(arg)) ||
    (args.has('--apply') && args.has('--dry-run'))) {
  throw new Error('Usage: node scripts/backfill-organizations.js [--dry-run | --apply]');
}
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required; no database is selected by default.');
if (args.has('--apply') && process.env.CONFIRM_ORGANIZATION_BACKFILL !== 'YES') {
  throw new Error('Apply requires CONFIRM_ORGANIZATION_BACKFILL=YES after review of dry-run output.');
}

try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, autoIndex: false });
  const result = await backfillOrganizations({ dryRun: !args.has('--apply') });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.ambiguous.length) process.exitCode = 2;
} finally {
  await mongoose.disconnect();
}
