import { describe, expect, it } from 'vitest';
import { matchVoiceItem, parseVoiceCommand } from './voiceCommand';

describe('voice drafts', () => {
  it('parses multiple packs and Indian digits without creating a sale', () => {
    const result = parseVoiceCommand('दो लक्स साबुन और ٣ बिस्कुट');
    expect(result.items).toMatchObject([{ productText: 'लक्स साबुन', quantity: 2 }, { productText: 'बिस्कुट', quantity: 3 }]);
  });
  it('keeps loose amount and weight unsupported', () => {
    expect(parseVoiceCommand('पांच का जीरा').items[0]).toMatchObject({ inputType: 'amount', amountPaise: 500, supported: false });
    expect(parseVoiceCommand('आधा किलो चीनी').items[0]).toMatchObject({ inputType: 'weight', quantity: .5, supported: false });
    expect(parseVoiceCommand('एक पाव चावल').items[0]).toMatchObject({ inputType: 'weight', supported: false });
  });
  it('requires an exact active in-stock variant', () => {
    const product = { name: 'Lux Soap', variants: [{ name: '₹10 pack', isActive: true, stock: 4 }] };
    expect(matchVoiceItem({ productText: 'Lux Soap', quantity: 2, supported: true }, [product])).toHaveLength(1);
    expect(matchVoiceItem({ productText: 'Soap', quantity: 2, supported: true }, [product])).toHaveLength(0);
  });
});
