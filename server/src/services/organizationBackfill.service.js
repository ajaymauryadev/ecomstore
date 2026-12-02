import mongoose from 'mongoose';
import Organization from '../models/Organization.js';
import StoreMembership from '../models/StoreMembership.js';
import Store from '../models/Store.js';
import User from '../models/User.js';

const OPERATOR_ROLES = ['store_owner', 'staff', 'packer', 'delivery'];
const same = (left, right) => String(left ?? '') === String(right ?? '');

// No identities are merged. A Store is eligible only when its recorded owner
// and that owner's legacy tenantId agree, with no competing owner claim.
export async function backfillOrganizations({ dryRun = true } = {}) {
  const report = { dryRun, eligible: 0, created: 0, alreadyLinked: 0, planned: [], ambiguous: [], customerIdentity: 'unchanged' };
  if (!dryRun) {
    await Promise.all([Organization.createIndexes(), StoreMembership.createIndexes()]);
  }
  const stores = await Store.find().select('_id name slug ownerId organizationId').sort({ _id: 1 }).lean();
  for (const snapshot of stores) {
    const storeId = snapshot._id;
    const operators = await User.find({ tenantId: storeId, role: { $in: OPERATOR_ROLES } })
      .select('_id role tenantId').lean();
    const owners = operators.filter((user) => user.role === 'store_owner');
    const owner = owners.length === 1 && owners[0];
    if (!snapshot.ownerId || !owner || !same(snapshot.ownerId, owner._id)) {
      report.ambiguous.push({ storeId: String(storeId), reason: 'owner reference and legacy owner tenant do not uniquely agree' });
      continue;
    }
    const knownOrganization = await Organization.findOne({ ownerUserId: owner._id }).lean();
    if (knownOrganization && !same(knownOrganization.primaryStoreId, storeId)) {
      report.ambiguous.push({ storeId: String(storeId), reason: 'owner already has a different primary store' });
      continue;
    }
    if (snapshot.organizationId && (!knownOrganization || !same(snapshot.organizationId, knownOrganization._id))) {
      report.ambiguous.push({ storeId: String(storeId), reason: 'store organization conflicts with owner organization' });
      continue;
    }
    const existing = await StoreMembership.find({ storeId }).lean();
    if (existing.some((membership) => !operators.some((user) =>
      same(user._id, membership.userId) && user.role === membership.role &&
      (!knownOrganization || same(knownOrganization._id, membership.organizationId))))) {
      report.ambiguous.push({ storeId: String(storeId), reason: 'existing membership conflicts with legacy operators' });
      continue;
    }
    report.eligible += 1;
    report.planned.push({
      storeId: String(storeId), ownerUserId: String(owner._id),
      operatorUserIds: operators.map((user) => String(user._id)),
      action: snapshot.organizationId && existing.length === operators.length ? 'already_linked'
        : snapshot.organizationId ? 'resume_memberships' : 'create_organization',
    });
    if (snapshot.organizationId && existing.length === operators.length) {
      report.alreadyLinked += 1;
      continue;
    }
    if (dryRun) continue;
    try {
      await mongoose.connection.transaction(async (session) => {
        const current = await Store.findById(storeId).session(session);
        if (!current || !same(current.ownerId, owner._id) ||
            (current.organizationId && knownOrganization && !same(current.organizationId, knownOrganization._id))) {
          throw new Error('Store ownership changed during backfill');
        }
        const organization = await Organization.findOneAndUpdate(
          { ownerUserId: owner._id },
          { $setOnInsert: { name: current.name, ownerUserId: owner._id, primaryStoreId: storeId,
            status: 'active', maxStores: 1, mayRequestStores: false } },
          { upsert: true, new: true, session }
        );
        if (!same(organization.primaryStoreId, storeId)) throw new Error('Owner primary store conflict');
        if (current.organizationId && !same(current.organizationId, organization._id)) {
          throw new Error('Store organization conflict');
        }
        const currentOperators = await User.find({ tenantId: storeId, role: { $in: OPERATOR_ROLES } })
          .select('_id role tenantId').session(session);
        if (currentOperators.length !== operators.length || currentOperators.some((user) =>
          !operators.some((prior) => same(prior._id, user._id) && prior.role === user.role))) {
          throw new Error('Store operators changed during backfill');
        }
        for (const user of currentOperators) {
          const membership = await StoreMembership.findOneAndUpdate(
            { userId: user._id, storeId },
            { $setOnInsert: { organizationId: organization._id, role: user.role, isActive: true } },
            { upsert: true, new: true, session }
          );
          if (!same(membership.organizationId, organization._id) || membership.role !== user.role) {
            throw new Error('Membership conflict');
          }
        }
        if (!current.organizationId) {
          current.organizationId = organization._id;
          await current.save({ session, validateModifiedOnly: true });
        }
      });
      report.created += 1;
    } catch (error) {
      report.ambiguous.push({ storeId: String(storeId), reason: error.message });
    }
  }
  return report;
}
