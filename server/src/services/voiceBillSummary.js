const rupees = minor => `₹${(minor / 100).toFixed(2)}`;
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
    return `${line.qty} ${unit}`;
  }
  if (line.amountMinor && !line.actualQuantityBase)
    return `${rupees(line.amountMinor)} का; वास्तविक मात्रा दर्ज नहीं`;
  return measuredQuantity(line.actualQuantityBase || line.quantityBase, line.view?.measurement);
}

export function summarizeVoiceBill(bill, totals) {
  const name = bill.displayName || 'मौजूदा';
  const rows = bill.lines.map((line, index) => {
    const label = [line.view?.name, line.view?.variantName].filter(Boolean).join(' ') || 'बिना नाम का सामान';
    return `${index + 1}. ${label}: ${quantity(line)}, लाइन ${rupees(line.view?.lineMinor || 0)}`;
  });
  return `${name} के बिल में ${bill.lines.length} आइटम हैं।${rows.length ? ' ' + rows.join('; ') + '।' : ''}`
    + `${totals.discountMinor ? ` छूट ${rupees(totals.discountMinor)}।` : ''} कुल ${rupees(totals.grandTotalMinor)}।`;
}
