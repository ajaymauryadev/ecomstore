import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  period: { type: String, required: true },
  reservedMicroUsd: { type: Number, default: 0, min: 0 },
  billedMicroUsd: { type: Number, default: 0, min: 0 },
  requests: { type: Number, default: 0, min: 0 },
  promptTokens: { type: Number, default: 0, min: 0 },
  completionTokens: { type: Number, default: 0, min: 0 },
  reasoningTokens: { type: Number, default: 0, min: 0 },
  days: { type: Map, of: Number, default: {} },
  months: { type: Map, of: Number, default: {} },
  freeDays: { type: Map, of: Number, default: {} },
  unresolvedCost: { type: Boolean, default: false },
}, { timestamps: true });
schema.index({ tenantId: 1, period: 1 });
export default mongoose.models.AssistantBudget || mongoose.model('AssistantBudget', schema);
