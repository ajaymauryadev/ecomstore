import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Store' },
  slug: { type: String, required: true },
  organizationId: mongoose.Schema.Types.ObjectId,
  requestedBy: mongoose.Schema.Types.ObjectId,
  state: { type: String, enum: ['running', 'failed', 'complete'], required: true },
  step: { type: Number, default: 0 },
  counts: mongoose.Schema.Types.Mixed,
  lastError: String,
  startedAt: Date,
  completedAt: Date,
  leaseUntil: Date,
  leaseOwner: String,
}, { timestamps: true });

export default mongoose.model('StoreDeletion', schema);
