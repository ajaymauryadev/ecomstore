import mongoose from 'mongoose';

// Only the validated quantity of a single addition may be replayed. No transcript or price.
const addition = new mongoose.Schema({
  key: String, kind: String, quantity: Number, unit: String, dimension: String, amountMinor: Number,
}, { _id: false });

const retailConversationSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, required: true },
  counterId: { type: String, required: true, maxlength: 80 },
  sessionId: { type: String, required: true, maxlength: 80 },
  activeBillId: { type: mongoose.Schema.Types.ObjectId, default: null },
  billVersion: { type: Number, default: null },
  recentItem: { lineId: String, variantId: String },
  recentAction: { kind: String, utteranceId: String, variantId: String, at: Date, addition },
  turns: { type: [new mongoose.Schema({
    kind: String, lineId: String, variantId: String, value: Number, unit: String, at: Date, addition,
  }, { _id: false })], default: [] },
  recentFinalizedBillId: { type: mongoose.Schema.Types.ObjectId, default: null },
  recentFinalizedAt: Date,
  lastReadBill: { billId: mongoose.Schema.Types.ObjectId, version: Number, expiresAt: Date },
  heldBillIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  pending: { type: mongoose.Schema.Types.Mixed, default: null },
  recentUtteranceIds: { type: [String], default: [] },
  lastText: String,
  lastTextAt: Date,
  expiresAt: { type: Date, required: true },
}, { timestamps: true });

retailConversationSchema.index({ tenantId: 1, actorId: 1, counterId: 1, sessionId: 1 }, { unique: true });
retailConversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default mongoose.model('RetailConversation', retailConversationSchema);
