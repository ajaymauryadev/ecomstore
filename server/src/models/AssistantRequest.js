import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, required: true },
  requestId: { type: String, required: true },
  provider: { type: String, required: true },
  model: { type: String, required: true },
  state: { type: String, enum: ['reserved', 'billed', 'unknown', 'released'], default: 'reserved' },
  reservedMicroUsd: { type: Number, default: 0 },
  billedMicroUsd: Number,
  promptTokens: Number,
  completionTokens: Number,
  reasoningTokens: Number,
  latencyMs: Number,
  expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 86400000) },
}, { timestamps: true });
schema.index({ tenantId: 1, actorId: 1, requestId: 1 });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default mongoose.models.AssistantRequest || mongoose.model('AssistantRequest', schema);
