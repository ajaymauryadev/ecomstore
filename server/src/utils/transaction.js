import mongoose from 'mongoose';
import { changeTags } from './changeTags.js';
import { affectsPlatformViews, incrementSyncRevision, revisionScope } from '../services/syncRevision.service.js';
import { afterCommitEffects } from './transactionEffects.js';

const TRANSACTION_OPTIONS = Object.freeze({
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  readPreference: 'primary',
});

export const runInTransaction = async (work, { req, tenantId } = {}) => {
  const session = await mongoose.startSession();
  let result;
  let recordedScopes = [];

  try {
    await session.withTransaction(async () => {
      session[afterCommitEffects] = [];
      recordedScopes = [];
      result = await work(session);
      // The invalidation is part of the authoritative commit, including when
      // the connection disappears before the response or socket publication.
      if (!req || ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ||
          req.skipSavedDataChange || result === null || result?.replayed || result?.changed === false || result?.created === false) return;
      const pathname = req.originalUrl.split('?')[0];
      const tags = changeTags(pathname);
      if (!tags.length) return;
      const scope = revisionScope(tenantId ?? req.tenantId);
      // Inbox reads belong to this recipient, not every tenant/platform view.
      const personal = /^\/api\/v1\/notifications(?:\/|$)/.test(pathname);
      recordedScopes = personal ? [`user:${req.user._id}:tenant:${tenantId ?? req.tenantId}`]
        : [...new Set([scope, ...(affectsPlatformViews(pathname) ? ['platform'] : [])])];
      for (const target of recordedScopes) await incrementSyncRevision(target, tags, { session });
    }, TRANSACTION_OPTIONS);
    if (req && recordedScopes.length) {
      req.recordedRevisionScopes = new Set([...(req.recordedRevisionScopes ?? []), ...recordedScopes]);
    }
    for (const effect of session[afterCommitEffects] ?? []) effect();
    return result;
  } finally {
    await session.endSession();
  }
};
