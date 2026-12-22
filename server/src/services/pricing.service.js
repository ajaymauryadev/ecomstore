import { AppError } from '../utils/AppError.js';
import { fromMinorUnits, percentOf, toMinorUnits } from '../utils/money.js';
import { assertLegacyCountVariant } from '../utils/measurement.js';

// Variant offerPrice is an approved unit price. Managed Offer documents do not
// have a billing contract and must never enter this calculation.
export function variantSellingPrice(variant, { wholesale = false } = {}) {
  assertLegacyCountVariant(variant);
  const mrpMinor = toMinorUnits(variant.retailPrice, 'retail price', { allowZero: false });
  const useWholesale = wholesale && variant.wholesalePrice != null;
  const value = useWholesale
    ? variant.wholesalePrice : (variant.offerPrice ?? variant.retailPrice);
  const priceMinor = toMinorUnits(value, 'selling price', { allowZero: false });
  if (!useWholesale && priceMinor > mrpMinor) throw new AppError('Product offer price configuration is invalid.', 409);
  return { priceMinor, mrpMinor };
}

export function calculateBillTotals({ subtotalMinor, discountMinor = 0, deliveryMinor = 0, taxPercent = 0 }) {
  if (![subtotalMinor, discountMinor, deliveryMinor].every(Number.isSafeInteger) ||
      subtotalMinor < 0 || discountMinor < 0 || discountMinor > subtotalMinor || deliveryMinor < 0) {
    throw new AppError('Calculated bill amounts are invalid.', 400);
  }
  const taxMinor = percentOf(subtotalMinor - discountMinor, taxPercent, 'total tax percentage');
  const grandTotalMinor = subtotalMinor - discountMinor + deliveryMinor + taxMinor;
  if (!Number.isSafeInteger(grandTotalMinor)) throw new AppError('Calculated bill total is invalid.', 409);
  return {
    subtotal: fromMinorUnits(subtotalMinor), couponDiscount: fromMinorUnits(discountMinor),
    deliveryCharge: fromMinorUnits(deliveryMinor), tax: fromMinorUnits(taxMinor),
    grandTotal: fromMinorUnits(grandTotalMinor),
    grandTotalMinor,
  };
}
