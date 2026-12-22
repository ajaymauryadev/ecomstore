import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId },
  requestId: { type: String, required: true },
  audioHash: { type: String },
  status: { type: String, enum: ['processing', 'succeeded', 'failed'], default: 'processing' },
  text: { type: String, default: '' },
  errorStatus: { type: Number },
  errorMessage: { type: String },
  // Keep the existing TTL index contract; old deployments may already have a 24 h index.
  createdAt: { type: Date, default: Date.now, expires: 86400 },
});
schema.index({ tenantId: 1, requestId: 1 }, { unique: true });
export default mongoose.model('VoiceRequest', schema);
