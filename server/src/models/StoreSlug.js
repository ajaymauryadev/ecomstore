import mongoose from 'mongoose';

const storeSlugSchema = new mongoose.Schema({
  slug: { type: String, required: true, unique: true },
  storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
}, { timestamps: true });

export default mongoose.model('StoreSlug', storeSlugSchema);
