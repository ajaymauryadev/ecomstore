import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  storeName: { type: String, required: true, trim: true, maxlength: 100 },
  proposedSlug: { type: String, required: true, lowercase: true, trim: true, match: /^[a-z0-9-]{3,50}$/ },
  address: { street: String, city: String, state: String, pincode: String, country: String },
  contact: { phone: String, email: String, whatsapp: String },
  idempotencyKey: { type: String, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending' },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store' },
  rejectionReason: { type: String, maxlength: 500 },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
}, { timestamps: true });

schema.index({ ownerUserId: 1, idempotencyKey: 1 }, { unique: true });
schema.index({ status: 1, createdAt: -1 });
export default mongoose.model('StoreRequest', schema);
