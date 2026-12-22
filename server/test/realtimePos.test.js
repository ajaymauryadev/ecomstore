import { test, expect, vi } from 'vitest';
import { createRealtimePosTools } from '../src/services/realtimePosTools.js';

vi.mock('../src/models/CounterBill.js', () => ({ default: {} }));
vi.mock('../src/models/Product.js', () => ({ default: {} }));
vi.mock('../src/services/voiceBilling.service.js', () => ({ executeVoiceBilling: vi.fn() }));

const product = { _id: 'product', name: 'Jeera', aliases: ['जीरा'], variants: [{ _id: 'variant', name: 'Loose' }] };
async function fixture(products = [product]) {
  let bill = null;
  const execute = vi.fn(async () => {
    bill = { _id: 'bill', version: 2, lines: [{ lineId: 'line', amountMinor: 200 }] };
    return { status: 'applied', bill };
  });
  const authorize = vi.fn(() => true);
  const { call } = await createRealtimePosTools({}, '', { readBill: () => bill, readProducts: () => products, execute, authorize });
  const search = await call('search', 'search_products', { query: 'जीरा' });
  const args = { token: search.products[0].token, kind: 'amount', value: 2, unit: 'rupees' };
  return { call, execute, args, authorize, change: () => { bill = { ...bill, version: 3 }; } };
}

test('₹2 jeera uses server IDs and paise, duplicate calls execute once, stale removal fails', async () => {
  const { call, execute, args, change } = await fixture();
  const results = await Promise.all([call('a', 'add_item', args), call('a', 'add_item', args)]);
  expect(results.map(r => r.status)).toEqual(['applied', 'applied']);
  expect(execute.mock.calls[0][2].action).toMatchObject({ items: [{ amountMinor: 200 }],
    resolvedItems: [{ productId: 'product', variantId: 'variant' }] });
  change();
  expect((await call('b', 'remove_item', { lineId: 'line' })).status).toBe('stale_bill');
  expect(execute).toHaveBeenCalledTimes(1);
});

test('ambiguous matches cannot be added, payment and invented identifiers cannot reach billing', async () => {
  const { call, execute, args } = await fixture([product, { ...product, _id: 'other' }]);
  expect(args.token).toBeNull();
  for (const [name, input] of [['add_item', args], ['remove_item', { lineId: 'other' }], ['finalize', {}]])
    expect((await call(name, name, input)).status).toBe('error');
  expect(execute).not.toHaveBeenCalled();
});

test('rechecks authorization and rejects injected prices', async () => {
  const { call, execute, args, authorize } = await fixture();
  expect((await call('a', 'add_item', { ...args, price: 1 })).status).toBe('error');
  authorize.mockReturnValue(false);
  expect((await call('b', 'add_item', args)).status).toBe('error');
  expect(execute).not.toHaveBeenCalled();
});

test('measurement result exposes only the selling rate and basis', async () => {
  const measurement = { dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
    rate: { basisQuantityBase: 1000000, retailMinor: 40000, purchaseMinor: 12345, wholesaleMinor: 20000 } };
  const { call } = await fixture([{ ...product, variants: [{ ...product.variants[0], measurement }] }]);
  const result = await call('again', 'search_products', { query: 'jeera' });
  expect(result.products[0].measurement).toEqual({ dimension: 'mass', baseUnit: 'mg',
    incrementBase: 1000, basisQuantityBase: 1000000, rateMinor: 40000 });
});

test('multiple searches retain distinct single-use product tokens for one shopping list', async () => {
  const rice = { _id: 'rice', name: 'Rice', variants: [{ _id: 'pack', name: '1 kg' }] };
  const { call, execute, args } = await fixture([product, rice]);
  const second = await call('s2', 'search_products', { query: 'Rice' });
  expect((await call('a', 'add_item', args)).status).toBe('applied');
  expect((await call('b', 'add_item', { token: second.products[0].token, value: 1, unit: 'piece', kind: 'count' })).status).toBe('applied');
  expect((await call('again', 'add_item', args)).status).toBe('error');
  expect(execute).toHaveBeenCalledTimes(2);
});
