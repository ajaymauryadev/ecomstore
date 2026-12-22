import { AppError } from './AppError.js';
import { toMinorUnits } from './money.js';

export const MAX_BASE_QUANTITY = 1_000_000_000_000;
export const MAX_LINE_MINOR = 1_000_000_000_000;
export const BASE_UNIT = Object.freeze({ count: 'count', mass: 'mg', volume: 'mL' });
const INPUT_UNITS = Object.freeze({
  piece: ['count', 1n, 0],
  mg: ['mass', 1n, 0], g: ['mass', 1_000n, 3], gram: ['mass', 1_000n, 3], kg: ['mass', 1_000_000n, 6],
  mL: ['volume', 1n, 0], ml: ['volume', 1n, 0], l: ['volume', 1_000n, 3], liter: ['volume', 1_000n, 3], litre: ['volume', 1_000n, 3],
});

export function safeBaseInteger(value, field, { allowZero = false, maximum = MAX_BASE_QUANTITY } = {}) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > maximum) {
    throw new AppError(`${field} must be a safe ${allowZero ? 'non-negative' : 'positive'} whole base quantity.`, 400);
  }
  return value;
}

export function safeMinorInteger(value, field, { allowZero = false } = {}) {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > MAX_LINE_MINOR) {
    throw new AppError(`${field} must be a safe ${allowZero ? 'non-negative' : 'positive'} paise amount.`, 400);
  }
  return value;
}

export function parseBaseQuantity(raw, unit, dimension, incrementBase = 1) {
  const definition = INPUT_UNITS[unit];
  if (!definition || definition[0] !== dimension) throw new AppError('Quantity unit does not match the stock dimension.', 400);
  const [,, decimals] = definition;
  const text = String(raw);
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) throw new AppError('Quantity must be a positive decimal without rounding.', 400);
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) throw new AppError('Quantity has more precision than the base unit supports.', 400);
  const scale = 10n ** BigInt(decimals);
  const units = BigInt(whole) * scale + BigInt(fraction.padEnd(decimals, '0') || '0');
  const base = units * definition[1] / scale;
  if (base > BigInt(MAX_BASE_QUANTITY)) throw new AppError('Quantity is outside the supported range.', 400);
  const quantityBase = safeBaseInteger(Number(base), 'quantity');
  const increment = safeBaseInteger(incrementBase, 'minimum increment');
  if (quantityBase % increment !== 0) throw new AppError('Quantity is below the permitted measurement increment.', 400);
  return quantityBase;
}

function roundedDivide(numerator, denominator) {
  if (denominator <= 0n || numerator < 0n) throw new AppError('Measurement rate is invalid.', 400);
  return (numerator + denominator / 2n) / denominator;
}

export function amountForQuantity({ quantityBase, basisQuantityBase, rateMinor, incrementBase = 1 }) {
  const quantity = safeBaseInteger(quantityBase, 'quantity');
  const basis = safeBaseInteger(basisQuantityBase, 'rate basis');
  const rate = safeMinorInteger(rateMinor, 'rate');
  const increment = safeBaseInteger(incrementBase, 'minimum increment');
  if (quantity % increment !== 0) throw new AppError('Quantity is below the permitted measurement increment.', 400);
  const line = roundedDivide(BigInt(quantity) * BigInt(rate), BigInt(basis));
  if (line > BigInt(MAX_LINE_MINOR) || line === 0n) throw new AppError('Line amount is outside the supported range.', 400);
  return Number(line);
}

export function costForQuantity({ quantityBase, basisQuantityBase, costMinor }) {
  safeBaseInteger(quantityBase, 'quantity');
  safeBaseInteger(basisQuantityBase, 'cost basis');
  if (costMinor == null) return null;
  safeMinorInteger(costMinor, 'cost rate', { allowZero: true });
  const amount = roundedDivide(BigInt(quantityBase) * BigInt(costMinor), BigInt(basisQuantityBase));
  if (amount > BigInt(MAX_LINE_MINOR)) throw new AppError('Line cost is outside the supported range.', 400);
  return Number(amount);
}

export function measuredLine(variant, request, { rateMinor } = {}) {
  const measurement = variant?.measurement;
  if (measurement?.version !== 1) throw new AppError('This variant is a count pack.', 400);
  const { dimension, baseUnit, incrementBase, rate } = measurement;
  const selectedRate = rateMinor ?? rate.offerMinor ?? rate.retailMinor;
  if (request.qty != null || request.price != null || request.quantityBasis != null) {
    throw new AppError('Measured lines require canonical quantity or amount fields.', 400);
  }
  let quantityBase;
  let expectedQuantityBase;
  let lineMinor;
  let measurementStatus;
  if (request.amountMinor != null) {
    const estimated = quantityForAmount({ requestedMinor: request.amountMinor,
      basisQuantityBase: rate.basisQuantityBase, rateMinor: selectedRate, incrementBase });
    expectedQuantityBase = estimated.expectedQuantityBase;
    quantityBase = expectedQuantityBase;
    lineMinor = estimated.lineMinor;
    measurementStatus = 'estimated';
    if (request.actualQuantityBase != null) {
      if (request.confirmActualMeasurement !== true) throw new AppError('Confirm the actual measurement explicitly.', 400);
      quantityBase = safeBaseInteger(request.actualQuantityBase, 'actual quantity');
      if (quantityBase % incrementBase) throw new AppError('Actual quantity violates the measurement increment.', 400);
      measurementStatus = 'measured';
    }
    if (request.quantityBase != null) throw new AppError('Choose amount or quantity for a measured line.', 400);
  } else {
    if (request.actualQuantityBase != null || request.confirmActualMeasurement != null) {
      throw new AppError('Actual measurement requires an amount sale.', 400);
    }
    quantityBase = safeBaseInteger(request.quantityBase, 'measured quantity');
    lineMinor = amountForQuantity({ quantityBase, basisQuantityBase: rate.basisQuantityBase,
      rateMinor: selectedRate, incrementBase });
    measurementStatus = 'measured';
  }
  return { version: 2, dimension, baseUnit, quantityBase, incrementBase,
    rateBasisQuantityBase: rate.basisQuantityBase, rateMinor: selectedRate, lineMinor,
    costMinor: costForQuantity({ quantityBase, basisQuantityBase: rate.basisQuantityBase,
      costMinor: rate.purchaseMinor }), measurementStatus,
    ...(expectedQuantityBase != null && { expectedQuantityBase }),
    ...(request.actualQuantityBase != null && { actualQuantityBase: quantityBase }) };
}

export function quantityForAmount({ requestedMinor, basisQuantityBase, rateMinor, incrementBase = 1 }) {
  const requested = safeMinorInteger(requestedMinor, 'requested amount');
  const basis = safeBaseInteger(basisQuantityBase, 'rate basis');
  const rate = safeMinorInteger(rateMinor, 'rate');
  const increment = safeBaseInteger(incrementBase, 'minimum increment');
  const steps = roundedDivide(BigInt(requested) * BigInt(basis), BigInt(rate) * BigInt(increment));
  const quantity = steps * BigInt(increment);
  if (quantity === 0n || quantity > BigInt(MAX_BASE_QUANTITY)) {
    throw new AppError('Requested amount cannot be measured at this increment.', 400);
  }
  return { expectedQuantityBase: Number(quantity), lineMinor: requested, measurementStatus: 'estimated' };
}

export function packageToBase(count, packageContent) {
  const quantity = safeBaseInteger(count, 'package count');
  if (packageContent?.version !== 1 || !['mass', 'volume'].includes(packageContent.dimension) ||
      packageContent.baseUnit !== BASE_UNIT[packageContent.dimension]) {
    throw new AppError('Explicit package content is required for conversion.', 400);
  }
  const content = safeBaseInteger(packageContent.quantityBase, 'package content');
  const base = BigInt(quantity) * BigInt(content);
  if (base > BigInt(MAX_BASE_QUANTITY)) throw new AppError('Converted quantity is outside the supported range.', 400);
  return Number(base);
}

export function stockPosition(availableBase, reservedBase = 0) {
  const available = safeBaseInteger(availableBase, 'available stock', { allowZero: true });
  const reserved = safeBaseInteger(reservedBase, 'reserved stock', { allowZero: true });
  const onHand = BigInt(available) + BigInt(reserved);
  if (onHand > BigInt(MAX_BASE_QUANTITY)) throw new AppError('Stock position is outside the supported range.', 400);
  return { availableBase: available, reservedBase: reserved, recordedOnHandBase: Number(onHand) };
}

export function variantDimension(variant) {
  return variant?.measurement?.version === 1 ? variant.measurement.dimension : 'count';
}

export function assertLegacyCountVariant(variant) {
  if (variant?.measurement != null) throw new AppError('Measured variants are configuration-only until measured transactions are enabled.', 409);
  return variant;
}

const MEASURED_REQUEST_FIELDS = Object.freeze([
  'quantityBasis', 'quantityBase', 'measurement', 'amountMinor', 'requestedAmountMinor',
  'baseUnit', 'dimension', 'weight', 'volume',
]);

export function assertLegacyQuantityRequest(item) {
  if (item && MEASURED_REQUEST_FIELDS.some((field) => Object.hasOwn(item, field))) {
    throw new AppError('Measured quantity fields are not supported by this legacy transaction endpoint.', 400);
  }
}

export function historicalLineBasis(item) {
  if (item.quantityBasis?.version === 2) return item.quantityBasis;
  return { version: 1, dimension: 'count', baseUnit: 'count', quantityBase: item.quantity,
    lineMinor: toMinorUnits(item.total ?? item.price * item.quantity, 'historical line total') };
}
