import { beforeAll, describe, expect, test } from 'vitest';
import mongoose from 'mongoose';
import { amountForQuantity, historicalLineBasis, packageToBase, parseBaseQuantity,
  quantityForAmount, stockPosition, measuredLine, MAX_BASE_QUANTITY } from '../src/utils/measurement.js';
let Product, Order, PurchaseEntry, StockLedger, Return, PackingSession, isDisposableMongoUri;
beforeAll(async () => {
  // The single fork keeps Mongoose's model registry across isolated Vitest files.
  for (const name of ['Product', 'Order', 'PurchaseEntry', 'StockLedger', 'Return', 'PackingSession']) {
    if (mongoose.models[name]) mongoose.deleteModel(name);
  }
  ({ default: Product } = await import('../src/models/Product.js'));
  ({ default: Order } = await import('../src/models/Order.js'));
  ({ default: PurchaseEntry } = await import('../src/models/PurchaseEntry.js'));
  ({ default: StockLedger } = await import('../src/models/StockLedger.js'));
  ({ default: Return } = await import('../src/models/Return.js'));
  ({ default: PackingSession } = await import('../src/models/PackingSession.js'));
  ({ isDisposableMongoUri } = await import('../src/services/measurementMigration.service.js'));
});

const id = () => new mongoose.Types.ObjectId();
const massRate = { basisQuantityBase: 1_000_000, retailMinor: 40_000,
  wholesaleMinor: null, offerMinor: null, purchaseMinor: null };
const measured = (overrides = {}) => ({ name: 'Loose jeera', unit: 'kg', retailPrice: 400,
  purchasePrice: null, stock: 0, lowStockLimit: 0, isActive: false,
  measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 100,
    rate: massRate }, ...overrides });
const lineBasis = (overrides = {}) => ({ version: 2, dimension: 'mass', baseUnit: 'mg',
  quantityBase: 12_500, incrementBase: 100, rateBasisQuantityBase: 1_000_000,
  rateMinor: 40_000, lineMinor: 500, costMinor: null, measurementStatus: 'estimated',
  expectedQuantityBase: 12_500, ...overrides });

describe('IR-01 canonical measurement and paise', () => {
  test('₹5 jeera, ₹10 haldi, 600g sugar and fractional kg use exact base quantities and paise', () => {
    expect(quantityForAmount({ requestedMinor: 500, basisQuantityBase: 1_000_000,
      rateMinor: 40_000, incrementBase: 100 })).toEqual({ expectedQuantityBase: 12_500,
      lineMinor: 500, measurementStatus: 'estimated' });
    expect(quantityForAmount({ requestedMinor: 1_000, basisQuantityBase: 1_000_000,
      rateMinor: 20_000, incrementBase: 100 }).expectedQuantityBase).toBe(50_000);
    expect(parseBaseQuantity('600', 'gram', 'mass')).toBe(600_000);
    expect(amountForQuantity({ quantityBase: 600_000, basisQuantityBase: 1_000_000,
      rateMinor: 4_500 })).toBe(2_700);
    expect(parseBaseQuantity('1.75', 'kg', 'mass')).toBe(1_750_000);
    expect(parseBaseQuantity('0.5', 'liter', 'volume')).toBe(500);
    expect(parseBaseQuantity('0.5', 'litre', 'volume')).toBe(500);
    expect(quantityForAmount({ requestedMinor: 90_000, basisQuantityBase: 1_000_000,
      rateMinor: 6_000, incrementBase: 1_000 }).expectedQuantityBase).toBe(15_000_000);
    expect(500 + 1_000 + 2_700).toBe(4_200);
  });

  test('nondividing rates round only at the line and amount sale retains the requested paise', () => {
    expect(amountForQuantity({ quantityBase: 3_000, basisQuantityBase: 1_000_000,
      rateMinor: 33_300, incrementBase: 100 })).toBe(100);
    expect(quantityForAmount({ requestedMinor: 100, basisQuantityBase: 1_000_000,
      rateMinor: 33_300, incrementBase: 100 })).toEqual({ expectedQuantityBase: 3_000,
      lineMinor: 100, measurementStatus: 'estimated' });
    expect(() => parseBaseQuantity('0.0000001', 'kg', 'mass')).toThrow();
    expect(() => parseBaseQuantity('1', 'kg', 'volume')).toThrow();
    expect(() => parseBaseQuantity('0.000001', 'kg', 'mass', 100)).toThrow();
    expect(() => quantityForAmount({ requestedMinor: 1, basisQuantityBase: 1_000_000,
      rateMinor: 40_000, incrementBase: 1_000 })).toThrow();
    expect(() => amountForQuantity({ quantityBase: MAX_BASE_QUANTITY + 1,
      basisQuantityBase: 1, rateMinor: 1 })).toThrow();
  });

  test('amount quotations remain exact across varied rates and never exceed half an increment of ideal quantity', () => {
    for (const rateMinor of [123, 333, 4_500, 20_000, 40_000, 99_999]) {
      for (const requestedMinor of [5, 17, 100, 500, 1_000, 12_345]) {
        const quote = quantityForAmount({ requestedMinor, basisQuantityBase: 1_000_000,
          rateMinor, incrementBase: 1 });
        expect(quote.lineMinor).toBe(requestedMinor);
        expect(quote.expectedQuantityBase).toBeGreaterThan(0);
        const difference = BigInt(quote.expectedQuantityBase) * BigInt(rateMinor) -
          BigInt(requestedMinor) * 1_000_000n;
        expect(difference < 0n ? -difference : difference).toBeLessThanOrEqual(BigInt(rateMinor) / 2n + 1n);
      }
    }
  });

  test('a labeled 1 kg legacy pack remains count; package conversion and stock position are explicit', async () => {
    const product = new Product({ tenantId: id(), name: 'Rice', variants: [{ name: '1 kg', unit: 'kg',
      retailPrice: 100, stock: 20, packageContent: { version: 1, dimension: 'mass', baseUnit: 'mg', quantityBase: 1_000_000 } }] });
    await product.validate();
    expect(product.variants[0].measurement).toBeUndefined();
    expect(packageToBase(2, product.variants[0].packageContent)).toBe(2_000_000);
    expect(stockPosition(94, 2)).toEqual({ availableBase: 94, reservedBase: 2, recordedOnHandBase: 96 });
    expect(historicalLineBasis({ quantity: 2, price: 100, total: 200 })).toEqual({
      version: 1, dimension: 'count', baseUnit: 'count', quantityBase: 2, lineMinor: 20_000,
    });
  });

  test('measured variants require matching rates, bounded canonical stock and unknown-vs-zero cost', async () => {
    const product = new Product({ tenantId: id(), name: 'Spices', variants: [measured()] });
    await product.validate();
    expect(product.variants[0].measurement.rate.purchaseMinor).toBeNull();
    const zeroCost = new Product({ tenantId: id(), name: 'Spices', variants: [measured({
      purchasePrice: 0, measurement: { ...measured().measurement,
        rate: { ...massRate, purchaseMinor: 0 } },
    })] });
    await zeroCost.validate();
    expect(zeroCost.variants[0].measurement.rate.purchaseMinor).toBe(0);
    await new Product({ tenantId: id(), name: 'Active measured', variants: [measured({ isActive: true, stock: 100_000 })] }).validate();
    for (const variant of [measured({ stock: MAX_BASE_QUANTITY + 1 }),
      measured({ measurement: { ...measured().measurement, baseUnit: 'mL' } }),
      measured({ retailPrice: 401 })]) {
      await expect(new Product({ tenantId: id(), name: 'Invalid', variants: [variant] }).validate()).rejects.toThrow();
    }
  });

  test('versioned order and purchase snapshots preserve exact billed totals; legacy remains unchanged', async () => {
    const item = { productId: id(), variantId: id(), name: 'Loose jeera', variantName: 'Loose',
      quantity: 12_500, mrp: 400, price: 400, quantityBasis: lineBasis() };
    const order = new Order({ tenantId: id(), orderType: 'counter', paymentMethod: 'counter',
      customerInfo: { name: 'Walk-in Customer' }, items: [item], pricing: { subtotal: 5, grandTotal: 5 } });
    await order.validate();
    expect(order.items[0].total).toBe(5);
    const purchase = new PurchaseEntry({ tenantId: id(), createdBy: id(), items: [{ productId: id(),
      variantId: id(), quantity: 12_500, purchasePrice: 200,
      quantityBasis: lineBasis({ rateMinor: 20_000, lineMinor: 250, costMinor: 250 }) }] });
    await purchase.validate();
    expect(purchase.totalAmount).toBe(2.5);
    const legacy = new Order({ tenantId: id(), orderType: 'counter', paymentMethod: 'counter',
      customerInfo: { name: 'Walk-in Customer' }, items: [{ name: '1 kg packet', quantity: 2, mrp: 100, price: 90 }] });
    await legacy.validate();
    expect(legacy.items[0].total).toBe(180);
    expect(legacy.items[0].quantityBasis).toBeUndefined();
    await expect(new Order({ tenantId: id(), orderType: 'counter', paymentMethod: 'counter',
      customerInfo: { name: 'Walk-in Customer' }, items: [{ ...item, quantity: 2 }] }).validate()).rejects.toThrow();
  });

  test('ledger, return and packing accept additive canonical snapshots without changing legacy quantity fields', async () => {
    const tenantId = id(), productId = id(), variantId = id(), actorId = id();
    const ledger = new StockLedger({ tenantId, productId, variantId, createdBy: actorId,
      movementType: 'ORDER_SOLD', quantityChange: -12_500, balanceBefore: 100_000,
      balanceAfter: 87_500, quantityBasis: { version: 2, dimension: 'mass', baseUnit: 'mg' } });
    await ledger.validate();
    const ret = new Return({ tenantId, type: 'customer_return', createdBy: actorId,
      createdByName: 'Owner', items: [{ name: 'Loose jeera', qty: 12_500,
        quantityBasis: lineBasis() }] });
    await ret.validate();
    const packing = new PackingSession({ tenantId, orderId: id(), staffId: actorId,
      staffName: 'Owner', items: [{ productId, variantId, name: 'Loose jeera', requiredQty: 12_500,
        quantityBasis: { version: 2, dimension: 'mass', baseUnit: 'mg' } }] });
    await packing.validate();
    ledger.balanceAfter = 87_499;
    await expect(ledger.validate()).rejects.toThrow();
    packing.items[0].quantityBasis.baseUnit = 'mL';
    await expect(packing.validate()).rejects.toThrow();
  });

  test('dry-run connection policy rejects non-disposable URIs', () => {
    expect(isDisposableMongoUri('mongodb://127.0.0.1:27017/local')).toBe(true);
    expect(isDisposableMongoUri('mongodb://localhost:27017/local')).toBe(true);
    expect(isDisposableMongoUri('mongodb+srv://host.example/db')).toBe(false);
    expect(isDisposableMongoUri('mongodb://host.example:27017/prod')).toBe(false);
  });

  test('actual weight confirmation changes stock quantity while the exact amount stays billed', () => {
    const variant = measured({ isActive: true }).measurement;
    const line = measuredLine({ measurement: variant }, { amountMinor: 500,
      actualQuantityBase: 12_400, confirmActualMeasurement: true });
    expect(line).toMatchObject({ lineMinor: 500, expectedQuantityBase: 12_500,
      actualQuantityBase: 12_400, quantityBase: 12_400, measurementStatus: 'measured' });
    expect(() => measuredLine({ measurement: variant }, { amountMinor: 500,
      actualQuantityBase: 12_400 })).toThrow();
    const volume = { version: 1, dimension: 'volume', baseUnit: 'mL', incrementBase: 1,
      rate: { basisQuantityBase: 1000, retailMinor: 12_500, purchaseMinor: 0 } };
    expect(measuredLine({ measurement: volume }, { quantityBase: 750 })).toMatchObject({
      quantityBase: 750, lineMinor: 9375, costMinor: 0, baseUnit: 'mL' });
  });
});
