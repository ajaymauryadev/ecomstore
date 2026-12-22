import { expect, test } from 'vitest';
import { bindReference, modelContext, proposedTurn, refreshTurns } from '../src/services/retailContext.js';

const rice = { productId: 'product-a', variantId: 'variant-a', lineId: 'line-a',
  view: { name: 'Rice', variantName: 'Loose', measurement: { dimension: 'mass', incrementBase: 1000 } },
  quantityBase: 1000000 };
const sugar = { productId: 'product-b', variantId: 'variant-b', lineId: 'line-b', amountMinor: 2000,
  view: { name: 'Sugar', variantName: 'Loose' } };
const soap = { productId: 'product-c', variantId: 'variant-c', lineId: 'line-c', qty: 2, view: { name: 'Soap' } };
const bill = { _id: 'bill-secret', displayName: 'Customer Name', version: 3, lines: [rice, sugar, soap],
  actions: [{ key: 'voice-key', version: 3 }] };
const proposal = () => proposedTurn({ kind: 'add_items', resolvedItems: [{ variantId: sugar.variantId }] }, 'voice-key', bill);
const state = () => ({ activeBillId: bill._id, billVersion: 2, recentAction: proposal(), turns: [
  { kind: 'add_items', lineId: soap.lineId, variantId: soap.variantId, at: new Date(), value: 2, unit: 'pieces' }] });

test('uses only committed values and omits account data, utterance IDs and product IDs', () => {
  const memory = state();
  refreshTurns(memory, bill, true);
  const { summary } = modelContext(bill, memory);
  expect(summary).toMatchObject({ count: 3, focus: 2, prior: 3, history: [
    { row: 3, value: 2, unit: 'pieces' }, { row: 2, value: 20, unit: 'INR' }] });
  expect(JSON.stringify(summary)).not.toMatch(/Customer Name|product-|variant-|line-|bill-secret|voice-key/);
});

test('manual changes, failed proposals, switching bills and elapsed time invalidate references', () => {
  for (const [next, changed, clock] of [[{ ...bill, actions: [{ key: 'manual', version: 3 }] }, true],
    [{ ...bill, version: 2 }, false], [{ ...bill, _id: 'other', actions: [] }, true],
    [bill, true, Date.now() + 310000], [{ ...bill, actions: [{ key: 'voice-key', version: 2 }] }, true]]) {
    const memory = state();
    refreshTurns(memory, next, changed, clock);
    expect(memory.recentItem).toBeUndefined();
    expect(memory.turns).toEqual([]);
  }
});

test('only four changes and eight visible rows go into the prompt, including the latest reference', () => {
  const memory = state();
  const rows = Array.from({ length: 15 }, (_, i) => ({ ...rice, lineId: 'n' + i, variantId: 'v' + i }));
  const large = { ...bill, lines: [...rows, sugar, soap] };
  for (let i = 0; i < 6; i++) {
    memory.recentAction = proposal();
    refreshTurns(memory, large, true);
  }
  const summary = modelContext(large, memory).summary;
  expect(summary.history).toHaveLength(4);
  expect(summary.lines).toHaveLength(8);
  expect(summary.lines.some((item) => item.name === 'Sugar')).toBe(true);
});

const memory = state();
refreshTurns(memory, bill, true);
const context = modelContext(bill, memory);
test.each([
  ['उसे तीस का कर दो', 'set_quantity', 2, 30, 'rs'],
  ['इसमें दस रुपये और बढ़ा दो', 'increase', 2, 30, 'rs'],
  ['उसमें 5 रुपये कम कर दो', 'decrease', 2, 15, 'rs'],
  ['पहले वाले में 250 ग्राम और', 'increase', 1, 1.25, 'kg'],
  ['पहले वाले को आधा किलो कर दो', 'set_quantity', 1, 0.5, 'kg'],
  ['पिछले वाले को चार कर दो', 'set_quantity', 3, 4, 'pieces'],
  ['make the last one three', 'set_quantity', 3, 3, 'pieces'],
])('binds the exact spoken quantity in %s', (text, kind, row, quantity, unit) => {
  expect(bindReference(text, { kind, row }, context)?.action).toMatchObject({
    kind: 'set_item_quantity', lineId: bill.lines[row - 1].lineId, quantity, unit });
});

test.each([
  ['उसे तीस का कर दो', 'set_quantity', 1], ['उसे हटा दो', 'remove_item', 3],
  ['उसको दस किलो कर दो', 'set_quantity', 2], ['उसको 20 रुपये घटाओ', 'decrease', 2],
  ['उसे 20 रुपये और 30 रुपये कर दो', 'set_quantity', 2], ['पहले वाले को 2 लीटर करो', 'set_quantity', 1],
  ['इसे 1 रुपये का करो', 'checkout_request', 2], ['उसे हटाओ', 'remove_item', 0],
  ['last one 2 रुपये', 'set_quantity', 3], ['last one 1.5', 'increase', 3],
  ['उसको 20 रुपये कम करो', 'remove_item', 2], ['पहला दूसरा हटा दो', 'remove_item', 1],
])('rejects wrong targets, units and unsafe decisions for %s', (text, kind, row) => {
  expect(bindReference(text, { kind, row }, context)).toBeNull();
});
