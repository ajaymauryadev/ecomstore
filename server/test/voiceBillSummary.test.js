import { expect, test } from 'vitest';
import { summarizeVoiceBill } from '../src/services/voiceBillSummary.js';

test('bill summary reports saved line prices and distinguishes amount estimate from measured quantity', () => {
  const bill = { displayName: 'राम खिलावन', discountMinor: 500, lines: [
    { amountMinor: 1000, quantityBase: 125000, view: { name: 'आटा', variantName: 'Loose',
      lineMinor: 1000, measurement: { dimension: 'mass', incrementBase: 1000,
        rate: { basisQuantityBase: 1_000_000, retailMinor: 8000 } } } },
    { qty: 2, view: { name: 'दूध', variantName: 'Packet', lineMinor: 5000 } },
    { quantityBase: 750000, view: { name: 'चावल', variantName: 'Loose',
      lineMinor: 3000, measurement: { dimension: 'mass' } } },
  ] };
  const summary = summarizeVoiceBill(bill, { discountMinor: 500, grandTotalMinor: 8500 });
  expect(summary).toContain('3 आइटम');
  expect(summary).toContain('आटा लगभग 125 ग्राम, ₹10');
  expect(summary).toContain('दूध 2 पैकेट, ₹50');
  expect(summary).toContain('चावल 750 ग्राम, ₹30');
  expect(summary).not.toContain('लाइन');
  expect(summary).not.toContain('वास्तविक मात्रा दर्ज नहीं');
  expect(summary).toContain('छूट ₹5');
  expect(summary).toContain('कुल ₹85');
});

test('amount sale keeps estimated and actual quantities distinct', () => {
  const measurement = { dimension: 'mass', incrementBase: 1000,
    rate: { basisQuantityBase: 1_000_000, retailMinor: 9000 } };
  const bill = { displayName: 'राजो', lines: [
    { amountMinor: 500, view: { name: 'Besan', variantName: 'Loose', lineMinor: 500, measurement } },
    { amountMinor: 500, actualQuantityBase: 57000,
      view: { name: 'Haldi', variantName: 'Loose', lineMinor: 500, measurement } },
    { amountMinor: 500, view: { name: 'Chilli', variantName: 'Loose', lineMinor: 500 } },
  ] };
  const summary = summarizeVoiceBill(bill, { discountMinor: 0, grandTotalMinor: 1500 });
  expect(summary).toContain('Besan लगभग 56 ग्राम, ₹5');
  expect(summary).toContain('Haldi 57 ग्राम, ₹5');
  expect(summary).toContain('Chilli मात्रा उपलब्ध नहीं, ₹5');
});

test('seven-item Rajo bill speaks each quantity and price without implementation wording', () => {
  const loose = (name, rateMinor) => ({ amountMinor: 500,
    view: { name, variantName: 'Loose', lineMinor: 500,
      measurement: { dimension: 'mass', incrementBase: 1000,
        rate: { basisQuantityBase: 1_000_000, retailMinor: rateMinor } } } });
  const piece = (name, lineMinor) => ({ qty: 1, view: { name, variantName: '1 piece', lineMinor } });
  const bill = { displayName: 'राजो', lines: [
    loose('Besan', 9000), loose('Haldi', 24000), loose('Chilli', 30000),
    piece('Milk', 3000), piece('Biscuit', 1000), piece('Salt', 2000),
    piece('Nonstic Pan', 76500),
  ] };
  expect(summarizeVoiceBill(bill, { discountMinor: 0, grandTotalMinor: 84000 }))
    .toBe('राजो के बिल में 7 आइटम हैं। Besan लगभग 56 ग्राम, ₹5; '
      + 'Haldi लगभग 21 ग्राम, ₹5; Chilli लगभग 17 ग्राम, ₹5; '
      + 'Milk एक पीस, ₹30; Biscuit एक पीस, ₹10; Salt एक पीस, ₹20; '
      + 'Nonstic Pan एक पीस, ₹765। कुल ₹840।');
});

test('measured quantity keeps base-unit precision', () => {
  const bill = { displayName: 'मौजूदा', discountMinor: 0, lines: [
    { quantityBase: 1_000_001, view: { name: 'जीरा', lineMinor: 500,
      measurement: { dimension: 'mass' } } },
  ] };
  expect(summarizeVoiceBill(bill, { discountMinor: 0, grandTotalMinor: 500 })).toContain('1.000001 किलो');
});
