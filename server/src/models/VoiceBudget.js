import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  period: { type: String, unique: true, required: true },
  spentUsd: { type: Number, default: 0 },
  days: { type: Map, of: Number, default: {} },
  stores: { type: Map, of: Number, default: {} },
  freeDays: { type: Map, of: Number, default: {} },
  freeMinutes: { type: Map, of: Number, default: {} },
}, { timestamps: true });

export default mongoose.model('VoiceBudget', schema);
