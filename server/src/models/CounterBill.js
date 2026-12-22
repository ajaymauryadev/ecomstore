import mongoose from 'mongoose';

const lineSchema = new mongoose.Schema({
  lineId: { type: String, required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, required: true },
  variantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  qty: Number,
  quantityBase: Number,
  amountMinor: Number,
  actualQuantityBase: Number,
  confirmActualMeasurement: Boolean,
  price: Number,
  quotedRateMinor: Number,
  discountPercent: Number,
  view: {
    name: String, variantName: String, unit: String, mrp: Number,
    maxStock: Number, lineMinor: Number, basePrice: Number, discountPercent: Number, measurement: mongoose.Schema.Types.Mixed,
  },
}, { _id: false, strict: true });

const actionSchema = new mongoose.Schema({
  key: { type: String, required: true },
  hash: { type: String, required: true },
  version: { type: Number, required: true },
}, { _id: false });

const counterBillSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, required: true },
  createKey: { type: String, required: true },
  displayName: { type: String, trim: true, maxlength: 80, default: '' },
  udharCustomerId: { type: mongoose.Schema.Types.ObjectId, default: null },
  counterId: { type: String, default: 'default', maxlength: 80 },
  active: { type: Boolean, default: false },
  previousBillIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
  reservedLines: { type: [{ productId: mongoose.Schema.Types.ObjectId, variantId: mongoose.Schema.Types.ObjectId, quantity: Number }], default: [] },
  status: { type: String, enum: ['open', 'held', 'finalized', 'void'], default: 'open' },
  version: { type: Number, default: 1, required: true },
  lines: { type: [lineSchema], default: [] },
  discountMinor: { type: Number, default: 0 },
  totals: { subtotalMinor: Number, discountMinor: Number, taxMinor: Number, grandTotalMinor: Number },
  undo: { type: mongoose.Schema.Types.Mixed, default: null },
  actions: { type: [actionSchema], default: [] },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  finalizedAt: Date,
}, { timestamps: true,
  toJSON: {
    transform(_document, value) {
      // Share eligibility with the counter without exposing the previous cart.
      value.canUndo = ['open', 'held'].includes(value.status) && Boolean(value.undo) && value.undo.version === value.version;
      delete value.actions;
      delete value.createKey;
      delete value.undo;
    },
  },
});

counterBillSchema.index({ tenantId: 1, actorId: 1, status: 1, updatedAt: -1 });
counterBillSchema.index({ tenantId: 1, _id: 1 });
counterBillSchema.index({ tenantId: 1, actorId: 1, createKey: 1 }, { unique: true });
counterBillSchema.index({ tenantId: 1, actorId: 1, counterId: 1, active: 1 },
  { unique: true, partialFilterExpression: { active: true } });

export default mongoose.model('CounterBill', counterBillSchema);
