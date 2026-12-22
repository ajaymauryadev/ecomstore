import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { collections } from './backupModels.js';
import { MEDIA_COLLECTION, deleteStoredImage } from './imageStorage.service.js';
import { UPLOADS_ROOT } from '../middleware/upload.js';
import Store from '../models/Store.js';
import StoreDeletion from '../models/StoreDeletion.js';
import StoreMembership from '../models/StoreMembership.js';
import SupportGrant from '../models/SupportGrant.js';
import RefreshToken from '../models/RefreshToken.js';
import SyncRevision from '../models/SyncRevision.js';
import VoiceRequest from '../models/VoiceRequest.js';
import Organization from '../models/Organization.js';
import User from '../models/User.js';
import StoreSlug from '../models/StoreSlug.js';
import { disconnectTenantSockets } from '../config/socket.js';
import { AppError } from '../utils/AppError.js';
import { logAudit } from './audit.service.js';
import { runInTransaction } from '../utils/transaction.js';

// Financial records have no approved expiry policy. An archive with any such rows cannot be purged.
const financial = ['orders', 'counterBills', 'purchases', 'stockLedger', 'udhar', 'udharEntries',
  'expenses', 'salaries', 'returns', 'dailyClosings', 'suppliers', 'couponUsage',
  'packingSessions', 'staffActivityLogs'];
const removable = Object.entries(collections).filter(([name]) => ![
  'plans', 'users', 'auditLogs', ...financial,
].includes(name));
const safeFile = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$/;
const leaseMs = 60_000;

export function deletionPolicy() {
  const days = Number(process.env.STORE_DELETION_RETENTION_DAYS);
  return {
    enabled: process.env.NODE_ENV !== 'production' && process.env.STORE_DELETION_ENABLED === 'true' &&
      process.env.STORE_DELETION_RECOVERY_APPROVED === 'true' &&
      Number.isSafeInteger(days) && days >= 1,
    retentionDays: Number.isSafeInteger(days) && days >= 1 ? days : null,
    productionDisabled: process.env.NODE_ENV === 'production',
  };
}

async function mediaKeys(id) {
  const keys = new Set();
  for (const prefix of ['public', 'private/payment-proofs', 'private/legacy-payment-proofs']) {
    const dir = path.join(UPLOADS_ROOT, ...prefix.split('/'), id);
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    for (const entry of entries) {
      if (!entry.isFile() || !safeFile.test(entry.name)) throw new AppError('Unsupported tenant media entry; manual review required.', 409);
      keys.add(`${prefix}/${id}/${entry.name}`);
    }
  }
  const assets = await mongoose.connection.db.collection(MEDIA_COLLECTION)
    .find({ tenantId: id }, { projection: { storageKey: 1 } }).toArray();
  for (const asset of assets) {
    const parts = String(asset.storageKey).split('/');
    if (!['public', 'private/payment-proofs', 'private/legacy-payment-proofs'].some((prefix) =>
      asset.storageKey.startsWith(`${prefix}/${id}/`)) || !safeFile.test(parts.at(-1))) {
      throw new AppError('Ambiguous media ownership; manual review required.', 409);
    }
    keys.add(asset.storageKey);
  }
  return [...keys].sort();
}

export async function previewStoreDeletion(id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError('Invalid Store ID.', 400);
  const store = await Store.findById(id).select('name slug organizationId ownerId administrativeStatus updatedAt').lean();
  const job = await StoreDeletion.findById(id).lean();
  if (!store && !job) throw new AppError('Store not found.', 404);
  if (!store) return { storeId: id, slug: job.slug, status: job.state, counts: job.counts,
    blockedBy: [], policy: deletionPolicy() };
  const counts = {};
  for (const [name, model] of Object.entries(collections)) {
    if (name === 'plans') continue;
    counts[name] = await model.countDocuments(name === 'customerProfiles' ? { storeId: id } : { tenantId: id });
  }
  counts.memberships = await StoreMembership.countDocuments({ storeId: id });
  counts.supportGrants = await SupportGrant.countDocuments({ storeId: id });
  counts.syncRevisions = await SyncRevision.countDocuments({ $or: [
    { _id: `tenant:${id}` }, { _id: { $regex: `^user:[a-f0-9]{24}:tenant:${id}$` } },
  ] });
  counts.tenantBoundUsersPreserved = await User.countDocuments({ tenantId: id });
  const keys = await mediaKeys(id);
  counts.media = keys.length;
  const policy = deletionPolicy();
  const blockedBy = [];
  if (store.administrativeStatus !== 'archived') blockedBy.push('Store must be archived.');
  if (financial.some((name) => counts[name] > 0)) blockedBy.push('Financial or legal retention records exist.');
  const legacyPath = new RegExp(`^/uploads/(?!${id}/)`);
  if (await Promise.all([
    Store.exists({ _id: id, $or: [
      { 'branding.logo': legacyPath }, { 'branding.banner': legacyPath },
      { 'paymentSettings.upiQrUrl': legacyPath },
    ] }),
    collections.products.exists({ tenantId: id, 'images.url': legacyPath }),
    collections.categories.exists({ tenantId: id, image: legacyPath }),
    collections.offers.exists({ tenantId: id, image: legacyPath }),
    collections.expenses.exists({ tenantId: id, receiptUrl: legacyPath }),
  ]).then((rows) => rows.some(Boolean))) blockedBy.push('Unscoped legacy media requires manual ownership review.');
  const assetRows = keys.length ? await mongoose.connection.db.collection(MEDIA_COLLECTION)
    .find({ storageKey: { $in: keys } }, { projection: { url: 1 } }).toArray() : [];
  const urls = [...keys.filter((key) => key.startsWith('public/'))
    .map((key) => `/uploads/${key.slice('public/'.length)}`),
  ...assetRows.map((asset) => asset.url).filter(Boolean)];
  if (urls.length && await User.exists({ avatar: { $in: urls } })) {
    blockedBy.push('A preserved user identity references tenant media.');
  }
  if (urls.length && await Promise.all([
    Store.exists({ _id: { $ne: id }, $or: [
      { 'branding.logo': { $in: urls } }, { 'branding.banner': { $in: urls } },
      { 'paymentSettings.upiQrUrl': { $in: urls } },
    ] }),
    collections.products.exists({ tenantId: { $ne: id }, 'images.url': { $in: urls } }),
    collections.categories.exists({ tenantId: { $ne: id }, image: { $in: urls } }),
    collections.offers.exists({ tenantId: { $ne: id }, image: { $in: urls } }),
    collections.expenses.exists({ tenantId: { $ne: id }, receiptUrl: { $in: urls } }),
    collections.orders.exists({ tenantId: { $ne: id }, 'items.image': { $in: urls } }),
    collections.packingSessions.exists({ tenantId: { $ne: id }, 'items.image': { $in: urls } }),
  ]).then((rows) => rows.some(Boolean))) blockedBy.push('Sibling store references tenant media.');
  if (!policy.enabled) blockedBy.push('Retention and recovery policy approval is not configured; permanent deletion is disabled.');
  if (policy.retentionDays && Date.now() - new Date(store.updatedAt).getTime() < policy.retentionDays * 86400000) {
    blockedBy.push('Archive retention period has not elapsed.');
  }
  if (job && job.state !== 'complete') blockedBy.push('Deletion is already in progress; use retry.');
  return { storeId: id, name: store.name, slug: store.slug, status: job?.state || 'not_started',
    counts, blockedBy, policy, eligible: blockedBy.length === 0 };
}

const steps = [
  async (id) => {
    const [members, profiles, boundUsers] = await Promise.all([
      StoreMembership.find({ storeId: id }).select('userId').lean(),
      collections.customerProfiles.find({ storeId: id }).select('userId').lean(),
      User.find({ tenantId: id }).select('_id').lean(),
    ]);
    await StoreMembership.updateMany({ storeId: id }, { $set: { isActive: false } });
    await SupportGrant.updateMany({ storeId: id }, { $set: { revokedAt: new Date() } });
    const userIds = [...new Set([...members.map((row) => String(row.userId)),
      ...profiles.map((row) => String(row.userId)), ...boundUsers.map((row) => String(row._id))])];
    await RefreshToken.updateMany({ userId: { $in: userIds } }, { $set: { isRevoked: true } });
    disconnectTenantSockets(id);
  },
  async (id) => {
    // Legacy favourites live on shared User identities. Remove only references to this store's products.
    const cursor = collections.products.find({ tenantId: id }).select('_id').lean().cursor();
    let ids = [];
    for await (const product of cursor) {
      ids.push(product._id);
      if (ids.length === 1000) {
        await User.updateMany({ favoriteProductIds: { $in: ids } }, { $pull: { favoriteProductIds: { $in: ids } } });
        ids = [];
      }
    }
    if (ids.length) await User.updateMany({ favoriteProductIds: { $in: ids } },
      { $pull: { favoriteProductIds: { $in: ids } } });
    for (const [name, model] of removable) {
      await model.deleteMany(name === 'customerProfiles' ? { storeId: id } : { tenantId: id });
    }
    // Transcripts are short-lived retry outcomes, never part of a tenant archive.
    await VoiceRequest.deleteMany({ tenantId: id });
  },
  async (id) => {
    const current = await previewStoreDeletion(id);
    if (current.blockedBy.some((reason) => reason.includes('tenant media'))) {
      throw new AppError('Media references changed during deletion; manual review required.', 409);
    }
    for (const key of await mediaKeys(id)) await deleteStoredImage(key, UPLOADS_ROOT);
    if ((await mediaKeys(id)).length) throw new AppError('Tenant media quota did not reconcile; retry cleanup.', 409);
  },
  async (id) => {
    await StoreMembership.deleteMany({ storeId: id });
    await SupportGrant.deleteMany({ storeId: id });
    await SyncRevision.deleteMany({ _id: { $in: [`tenant:${id}`] } });
    await SyncRevision.deleteMany({ _id: { $regex: `^user:[a-f0-9]{24}:tenant:${id}$` } });
    await User.updateMany({ tenantId: id }, { $unset: { tenantId: '' } });
  },
  async (id, job) => {
    // A tombstone retains the slug; historical audit and request IDs remain intact.
    for (const name of financial) {
      if (await collections[name].exists({ tenantId: id })) {
        throw new AppError('Retained financial records appeared during deletion.', 409);
      }
    }
    await StoreSlug.updateOne({ slug: job.slug, storeId: id },
      { $setOnInsert: { slug: job.slug, storeId: id } }, { upsert: true });
    const result = await Store.deleteOne({ _id: id, administrativeStatus: 'archived' });
    if (!result.deletedCount && await Store.exists({ _id: id })) {
      throw new AppError('Store was restored during deletion; manual review required.', 409);
    }
    if (job.organizationId) {
      const sibling = await Store.findOne({ organizationId: job.organizationId }).select('_id').sort({ createdAt: 1 }).lean();
      await Organization.updateOne({ _id: job.organizationId, primaryStoreId: id },
        { $set: { primaryStoreId: sibling?._id || null } });
    }
  },
];

export async function executeStoreDeletion(id, actor, req, { retry = false } = {}) {
  const policy = deletionPolicy();
  if (!policy.enabled) throw new AppError('Permanent deletion is disabled pending retention and recovery policy approval.', 403);
  let job = await StoreDeletion.findById(id);
  if (!job) {
    if (retry) throw new AppError('No deletion to retry.', 404);
    const preview = await previewStoreDeletion(id);
    if (!preview.eligible) throw new AppError(preview.blockedBy.join(' '), 409);
    // Archive state is the authorization boundary for API, sockets and offline replay.
    const organizationId = (await Store.findById(id).select('organizationId').lean())?.organizationId;
    job = await runInTransaction(async (session) => {
      const [created] = await StoreDeletion.create([{ _id: id, slug: preview.slug,
        organizationId, requestedBy: actor._id, state: 'failed', step: 0,
        counts: preview.counts, startedAt: new Date() }], { session });
      await logAudit({ tenantId: id, action: 'store_permanent_deletion_started', user: actor, req, session,
        description: `Permanent deletion started for exact Store ID ${id}; slug ${created.slug}.` });
      return created;
    });
  }
  if (job.state === 'complete') return job;
  const leaseOwner = randomUUID();
  const claimed = await StoreDeletion.findOneAndUpdate({ _id: id,
    $or: [{ state: 'failed' }, { state: 'running', leaseUntil: { $lt: new Date() } }] },
  { $set: { state: 'running', leaseUntil: new Date(Date.now() + leaseMs), leaseOwner, lastError: null } }, { new: true });
  if (!claimed) throw new AppError('Deletion is running; retry after its lease expires.', 409);
  const heartbeat = setInterval(() => {
    void StoreDeletion.updateOne({ _id: id, state: 'running', leaseOwner },
      { $set: { leaseUntil: new Date(Date.now() + leaseMs) } }).catch(() => {});
  }, 15_000);
  heartbeat.unref?.();
  try {
    for (let step = claimed.step; step < steps.length; step++) {
      await steps[step](id, claimed);
      const updated = await StoreDeletion.updateOne({ _id: id, state: 'running', leaseOwner },
        { $set: { step: step + 1, leaseUntil: new Date(Date.now() + leaseMs) } });
      if (!updated.matchedCount) throw new AppError('Deletion lease changed; retry from persisted step.', 409);
    }
    await runInTransaction(async (session) => {
      const current = await StoreDeletion.findOne({ _id: id, leaseOwner, state: 'running' }).session(session);
      if (!current) throw new AppError('Deletion lease changed; retry from persisted step.', 409);
      await logAudit({ tenantId: id, action: 'store_permanent_deletion_completed', user: actor, req, session,
        description: `Permanent deletion completed for exact Store ID ${id}; slug ${job.slug}.` });
      await StoreDeletion.updateOne({ _id: id, leaseOwner },
        { $set: { state: 'complete', completedAt: new Date(), leaseUntil: null } }, { session });
    });
  } catch (error) {
    await StoreDeletion.updateOne({ _id: id, leaseOwner },
      { $set: { state: 'failed', lastError: error.message, leaseUntil: null } });
    throw error;
  } finally {
    clearInterval(heartbeat);
  }
  return StoreDeletion.findById(id).lean();
}
