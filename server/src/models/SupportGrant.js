import mongoose from 'mongoose';

const supportGrantSchema = new mongoose.Schema({
  adminId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', default: null },
  reason: { type: String, required: true, maxlength: 500 },
  operations: { type: [String], default: [] },
  expiresAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
}, { timestamps: true });

supportGrantSchema.index({ storeId: 1, createdAt: -1 });
export default mongoose.model('SupportGrant', supportGrantSchema);
