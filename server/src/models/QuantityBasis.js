import mongoose from 'mongoose';
import { BASE_UNIT, safeBaseInteger, safeMinorInteger } from '../utils/measurement.js';

const basisFields = {
  version: { type: Number, required: true, enum: [2] },
  dimension: { type: String, required: true, enum: Object.keys(BASE_UNIT) },
  baseUnit: { type: String, required: true, enum: Object.values(BASE_UNIT) },
};

export const stockBasisSchema = new mongoose.Schema(basisFields, { _id: false });
stockBasisSchema.pre('validate', function validateStockBasis(next) {
  if (this.baseUnit !== BASE_UNIT[this.dimension]) return next(new Error('Stock basis unit does not match its dimension.'));
  next();
});

export const monetaryLineBasisSchema = new mongoose.Schema({
  ...basisFields,
  quantityBase: { type: Number, required: true },
  incrementBase: { type: Number, required: true },
  rateBasisQuantityBase: { type: Number, required: true },
  rateMinor: { type: Number, required: true },
  lineMinor: { type: Number, required: true },
  costMinor: { type: Number, default: null },
  measurementStatus: { type: String, required: true, enum: ['pack', 'estimated', 'measured'] },
  expectedQuantityBase: Number,
  actualQuantityBase: Number,
}, { _id: false });

monetaryLineBasisSchema.pre('validate', function validateLineBasis(next) {
  try {
    if (this.baseUnit !== BASE_UNIT[this.dimension]) throw new Error('Line basis unit does not match its dimension.');
    safeBaseInteger(this.quantityBase, 'line quantity');
    safeBaseInteger(this.incrementBase, 'line increment');
    safeBaseInteger(this.rateBasisQuantityBase, 'rate basis');
    safeMinorInteger(this.rateMinor, 'line rate');
    safeMinorInteger(this.lineMinor, 'line amount', { allowZero: true });
    if (this.costMinor != null) safeMinorInteger(this.costMinor, 'line cost', { allowZero: true });
    if (this.quantityBase % this.incrementBase !== 0) throw new Error('Line quantity violates its increment.');
    if (this.expectedQuantityBase != null) safeBaseInteger(this.expectedQuantityBase, 'expected quantity');
    if (this.actualQuantityBase != null) safeBaseInteger(this.actualQuantityBase, 'actual quantity');
    if (this.dimension === 'count' && this.measurementStatus !== 'pack') throw new Error('Count line must be a pack.');
    if (this.dimension !== 'count' && this.measurementStatus === 'pack') throw new Error('Measured line cannot be a pack.');
    next();
  } catch (error) { next(error); }
});
