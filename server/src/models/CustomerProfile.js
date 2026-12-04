import mongoose from 'mongoose';

const customerProfileSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  savedAddresses: [{
    label: { type: String, default: 'Home' }, line1: String, landmark: String,
    city: String, state: String, pincode: String,
    isDefault: { type: Boolean, default: false },
  }],
  favoriteProductIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
}, { timestamps: true });

customerProfileSchema.index({ userId: 1, storeId: 1 }, { unique: true });
customerProfileSchema.index({ storeId: 1, userId: 1 });

export default mongoose.model('CustomerProfile', customerProfileSchema);
