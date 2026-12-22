import { describe, expect, it } from 'vitest';
import { parseDemoText, productById, quoteLine } from './sk2Fixture';

describe('SK2-01 synthetic prototype quotes only', () => {
  it('shows the client examples as a ₹42.00 draft without mutating any product', () => {
    const before = productById('jeera').stockBase;
    const lines = [
      quoteLine(productById('jeera'), { mode: 'amount', value: 5, unit: '₹' }),
      quoteLine(productById('haldi'), { mode: 'amount', value: 10, unit: '₹' }),
      quoteLine(productById('sugar'), { mode: 'weight', value: 600, unit: 'g' }),
    ];
    expect(lines.map((line) => [line.paise, line.base, line.estimated])).toEqual([
      [500, 12500, true], [1000, 50000, true], [2700, 600000, false],
    ]);
    expect(lines.reduce((sum, line) => sum + line.paise, 0)).toBe(4200);
    expect(productById('jeera').stockBase).toBe(before);
  });

  it('keeps packs distinct from loose amounts and rejects incompatible or excess inputs', () => {
    expect(quoteLine(productById('biscuit'), { mode: 'pack', value: 2, unit: 'pack' }).paise).toBe(2000);
    expect(quoteLine(productById('biscuit'), { mode: 'amount', value: 10, unit: '₹' }).error).toBeTruthy();
    expect(quoteLine(productById('sugar'), { mode: 'weight', value: 21, unit: 'kg' }).error).toBeTruthy();
    expect(quoteLine(productById('sugar'), { mode: 'weight', value: 0, unit: 'g' }).error).toBeTruthy();
  });

  it('previews mass, volume and piece values with explicit units', () => {
    expect(quoteLine(productById('sugar'), { mode: 'weight', value: 1.75, unit: 'kg' }).base).toBe(1750000);
    expect(quoteLine(productById('oil'), { mode: 'volume', value: 500, unit: 'mL' }).paise).toBe(6000);
    expect(quoteLine(productById('soap'), { mode: 'piece', value: 2, unit: 'pc' }).paise).toBe(5000);
  });

  it('accepts explicit fixture text and asks for a unit when unclear', () => {
    expect(parseDemoText('jeera 5 ka').paise).toBe(500);
    expect(parseDemoText('cheeni 600 gram').paise).toBe(2700);
    expect(parseDemoText('5 jeera').error).toMatch(/Unit is unclear/);
    expect(parseDemoText('unknown item 5 ka').error).toMatch(/exact product/);
  });
});
