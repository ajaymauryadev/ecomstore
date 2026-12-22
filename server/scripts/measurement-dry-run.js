import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
import { isDisposableMongoUri, rehearseMeasuredVariant } from '../src/services/measurementMigration.service.js';

const args = Object.fromEntries(process.argv.slice(2).map((part, index, all) =>
  part.startsWith('--') ? [part.slice(2), all[index + 1]] : null).filter(Boolean));
const uri = args.uri;
if (!process.argv.includes('--dry-run') || !isDisposableMongoUri(uri) || !args.proposal) {
  throw new Error('Use --dry-run --uri mongodb://127.0.0.1:PORT/... --proposal PATH with a disposable database.');
}
mongoose.set('autoIndex', false);
mongoose.set('autoCreate', false);
try {
  const input = JSON.parse(await readFile(args.proposal, 'utf8'));
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  const result = await rehearseMeasuredVariant(input);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} finally {
  await mongoose.disconnect();
}
