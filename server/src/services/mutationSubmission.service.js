import { createHash } from 'node:crypto';
import { runInTransaction } from '../utils/transaction.js';
import { AppError } from '../utils/AppError.js';

// Receipts live with the business record, so recovery preserves deduplication.
export async function submitMutation({ req, Model }, createRecord) {
  const key = req.get('Idempotency-Key');
  if (key === undefined) return { record: await runInTransaction(createRecord, { req }), replayed: false };
  if (!/^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/.test(key)) throw new AppError('Invalid Idempotency-Key header.', 400);
  const keyHash = createHash('sha256').update(key).digest('hex');
  const requestHash = createHash('sha256').update(JSON.stringify([String(req.user._id), req.body], (_, value) =>
    value && Object.getPrototypeOf(value) === Object.prototype
      ? Object.fromEntries(Object.keys(value).sort().map((field) => [field, value[field]])) : value)).digest('hex');
  const query = () => Model.findOne({ tenantId: req.tenantId, 'mutationSubmission.keyHash': keyHash }).select('+mutationSubmission');
  const replay = (record) => {
    if (record.mutationSubmission.requestHash !== requestHash) throw new AppError('This submission key was already used with different details.', 409);
    return { record, replayed: true };
  };
  let result;
  try {
    result = await runInTransaction(async (session) => {
      const existing = await query().session(session);
      if (existing) return replay(existing);
      const record = await createRecord(session);
      record.mutationSubmission = { keyHash, requestHash };
      await record.save({ session });
      return { record, replayed: false };
    }, { req });
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.['mutationSubmission.keyHash']) throw error;
    const existing = await query().readConcern('majority');
    if (!existing) throw new AppError('The original mutation is still being confirmed. Retry this submission.', 503);
    result = replay(existing);
  }
  req.skipSavedDataChange = result.replayed;
  // Private request fingerprints are never part of the API response.
  result.record.set('mutationSubmission', undefined);
  return result;
}
