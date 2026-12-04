import 'dotenv/config';
import mongoose from 'mongoose';
import Store from '../src/models/Store.js';
import StoreSlug from '../src/models/StoreSlug.js';

const apply = process.argv.includes('--apply');
if (apply && process.env.NODE_ENV === 'production') throw new Error('Production changes require a separate reviewed migration.');

await mongoose.connect(process.env.MONGODB_URI);
try {
  const stores = await Store.find().select('_id slug').lean();
  const claims = await StoreSlug.find().select('slug storeId').lean();
  const bySlug = new Map(claims.map((claim) => [claim.slug, claim]));
  const seen = new Map();
  const conflicts = [];
  const missing = [];
  for (const store of stores) {
    const slug = store.slug;
    const id = String(store._id);
    if (!slug || (seen.has(slug) && seen.get(slug) !== id)) {
      conflicts.push({ slug, storeId: id, reason: 'missing_or_duplicate_store_slug' });
    } else if (bySlug.has(slug) && String(bySlug.get(slug).storeId) !== id) {
      conflicts.push({ slug, storeId: id, reason: 'claimed_by_another_store' });
    } else if (!bySlug.has(slug)) {
      missing.push({ slug, storeId: store._id });
    }
    seen.set(slug, id);
  }
  if (apply && conflicts.length === 0) {
    for (const entry of missing) await StoreSlug.updateOne(
      { slug: entry.slug }, { $setOnInsert: { slug: entry.slug, storeId: entry.storeId } }, { upsert: true });
  }
  console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', stores: stores.length,
    existingClaims: claims.length, missingClaims: missing.map(({ slug, storeId }) => ({ slug, storeId })),
    conflicts, applied: apply && conflicts.length === 0 ? missing.length : 0 }, null, 2));
  if (conflicts.length) process.exitCode = 2;
} finally {
  await mongoose.disconnect();
}
