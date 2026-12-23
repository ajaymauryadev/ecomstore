import { quantityForAmount } from '../utils/measurement.js';

const rupees = minor => `₹${minor % 100 ? (minor / 100).toFixed(2) : minor / 100}`;
const decimal = (base, divisor) => {
  const whole = Math.floor(base / divisor);
  const fraction = String(base % divisor).padStart(String(divisor).length - 1, '0').replace(/0+$/u, '');
  return fraction ? `${whole}.${fraction}` : String(whole);
};

function measuredQuantity(base, measurement) {
  if (!Number.isSafeInteger(base) || base <= 0) return 'मात्रा दर्ज नहीं';
  if (measurement?.dimension === 'mass')
    return base >= 1_000_000 ? `${decimal(base, 1_000_000)} किलो` : `${decimal(base, 1000)} ग्राम`;
  if (measurement?.dimension === 'volume')
    return base >= 1000 ? `${decimal(base, 1000)} लीटर` : `${base} मिलीलीटर`;
  return 'मात्रा दर्ज नहीं';
}

function quantity(line) {
  if (Number.isSafeInteger(line.qty) && line.qty > 0) {
    const unit = /packet|pack|पैकेट/u.test([line.view?.variantName, line.view?.unit].join(' ').toLowerCase())
      ? 'पैकेट' : 'पीस';
    return `${line.qty === 1 ? 'एक' : line.qty} ${unit}`;
  }
  if (line.amountMinor && !line.actualQuantityBase) {
    const measurement = line.view?.measurement;
    const rate = measurement?.rate;
    if (rate) {
      try {
        const estimate = quantityForAmount({ requestedMinor: line.amountMinor,
          basisQuantityBase: rate.basisQuantityBase, rateMinor: rate.offerMinor ?? rate.retailMinor,
          incrementBase: measurement.incrementBase }).expectedQuantityBase;
        return `लगभग ${measuredQuantity(estimate, measurement)}`;
      } catch { /* A saved quote may lack a usable rate; do not invent a quantity. */ }
    }
    return 'मात्रा उपलब्ध नहीं';
  }
  return measuredQuantity(line.actualQuantityBase || line.quantityBase, line.view?.measurement);
}

export function summarizeVoiceBill(bill, totals) {
  const name = bill.displayName || 'मौजूदा';
  const rows = bill.lines.map((line) => {
    const variant = String(line.view?.variantName || '').trim();
    const genericVariant = /^(?:loose|pack(?:et)?|\d+\s*(?:pieces?|pcs?|पीस|पैकेट))$/iu.test(variant);
    const label = [line.view?.name, ...(!genericVariant && variant ? [variant] : [])].filter(Boolean).join(' ')
      || 'बिना नाम का सामान';
    return `${label} ${quantity(line)}, ${rupees(line.view?.lineMinor || 0)}`;
  });
  return `${name} के बिल में ${bill.lines.length} आइटम हैं।${rows.length ? ' ' + rows.join('; ') + '।' : ''}`
    + `${totals.discountMinor ? ` छूट ${rupees(totals.discountMinor)}।` : ''} कुल ${rupees(totals.grandTotalMinor)}।`;
}
