import mongoose from 'mongoose';

const organizationSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  primaryStoreId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
  status: { type: String, enum: ['active', 'suspended'], default: 'active' },
  // null is the explicit unlimited value; existing organizations start with one slot.
  maxStores: { type: Number, default: 1, min: 1, validate: (value) => value == null || Number.isInteger(value) },
  mayRequestStores: { type: Boolean, default: false },
  provisioningVersion: { type: Number, default: 0 },
}, { timestamps: true });

organizationSchema.index({ ownerUserId: 1 }, { unique: true });

export default mongoose.model('Organization', organizationSchema);
