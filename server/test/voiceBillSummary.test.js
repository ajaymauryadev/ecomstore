import { expect, test } from 'vitest';
import { summarizeVoiceBill } from '../src/services/voiceBillSummary.js';

test('bill summary reports saved line prices and distinguishes amount estimate from measured quantity', () => {
  const bill = { displayName: 'राम खिलावन', discountMinor: 500, lines: [
    { amountMinor: 1000, quantityBase: 125000, view: { name: 'आटा', variantName: 'Loose',
      lineMinor: 1000, measurement: { dimension: 'mass' } } },
    { qty: 2, view: { name: 'दूध', variantName: 'Packet', lineMinor: 5000 } },
    { quantityBase: 750000, view: { name: 'चावल', variantName: 'Loose',
      lineMinor: 3000, measurement: { dimension: 'mass' } } },
  ] };
  const summary = summarizeVoiceBill(bill, { discountMinor: 500, grandTotalMinor: 8500 });
  expect(summary).toContain('3 आइटम');
  expect(summary).toContain('आटा Loose: ₹10.00 का; वास्तविक मात्रा दर्ज नहीं, लाइन ₹10.00');
  expect(summary).toContain('दूध Packet: 2 पैकेट, लाइन ₹50.00');
  expect(summary).toContain('चावल Loose: 750 ग्राम, लाइन ₹30.00');
  expect(summary).toContain('छूट ₹5.00');
  expect(summary).toContain('कुल ₹85.00');
});

test('measured quantity keeps base-unit precision', () => {
  const bill = { displayName: 'मौजूदा', discountMinor: 0, lines: [
    { quantityBase: 1_000_001, view: { name: 'जीरा', lineMinor: 500,
      measurement: { dimension: 'mass' } } },
  ] };
  expect(summarizeVoiceBill(bill, { discountMinor: 0, grandTotalMinor: 500 })).toContain('1.000001 किलो');
});
