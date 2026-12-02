import mongoose from 'mongoose';

const storeMembershipSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
  role: { type: String, enum: ['store_owner', 'staff', 'packer', 'delivery'], required: true },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

storeMembershipSchema.index({ userId: 1, storeId: 1 }, { unique: true });
storeMembershipSchema.index({ storeId: 1, role: 1, isActive: 1 });
storeMembershipSchema.index({ organizationId: 1, storeId: 1 });

export default mongoose.model('StoreMembership', storeMembershipSchema);
