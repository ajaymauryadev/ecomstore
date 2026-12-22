import { describe, expect, test } from 'vitest';
import { normalizeCommand, parseRetailCommand } from '../src/services/retailCommand.parser.js';

describe('IR-05 deterministic command plans', () => {
  test('parses named multi-line commands and price variants without inventing payment', () => {
    expect(parseRetailCommand('Ajay ko 2 shampoo, 2 das wali Lux sabun aur 400 gram besan')).toMatchObject({
      intent: 'add', target: 'Ajay', items: [
        { kind: 'count', quantity: 2, productText: 'shampoo' },
        { kind: 'count', quantity: 2, variantPriceMinor: 1000, productText: 'lux sabun' },
        { kind: 'measured', quantity: 400, productText: 'besan' },
      ],
    });
  });
  test('parses Hindi numbers, fractions, rupee amount, and defaults bare items to Quick Sale', () => {
    expect(normalizeCommand('५ का जीरा')).toBe('5 का जीरा');
    expect(parseRetailCommand('पाँच का जीरा')).toMatchObject({ intent: 'add', target: 'quick', items: [{ amountMinor: 500 }] });
    expect(parseRetailCommand('आधा किलो चीनी').items[0]).toMatchObject({ quantity: .5, dimension: 'mass' });
    expect(parseRetailCommand('सवा किलो चावल').items[0]).toMatchObject({ quantity: 1.25, dimension: 'mass' });
    expect(parseRetailCommand('निन्यानवे packet Nirma').items[0]).toMatchObject({ quantity: 99, kind: 'count' });
  });
  test('holds captured context before adding to Quick Sale', () => {
    expect(parseRetailCommand('Isko roko, 4 shampoo quick sale mein dalo')).toMatchObject({ intent: 'add', target: 'quick', holdContext: true,
      items: [{ quantity: 4, productText: 'shampoo' }] });
  });
  test('clarifies corrections and missing counts, quotes payment without committing', () => {
    expect(parseRetailCommand('nahi 500 nahi 50').intent).toBe('clarify');
    expect(parseRetailCommand('shampoo').intent).toBe('clarify');
    expect(parseRetailCommand('Ajay ka bill final karo')).toMatchObject({ intent: 'quote', target: 'ajay' });
    expect(parseRetailCommand('usme do aur').intent).toBe('clarify');
  });
});
