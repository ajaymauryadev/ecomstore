const digits = '०१२३४५६७८९٠١٢٣٤٥٦٧٨٩';
const numbers = { ek: 1, एक: 1, do: 2, दो: 2, teen: 3, तीन: 3, char: 4, चार: 4, paanch: 5, पांच: 5, पाँच: 5, das: 10, दस: 10, bees: 20, बीस: 20, pachaas: 50, पचास: 50, aadha: .5, आधा: .5, pav: .25, पाव: .25, sava: 1.25, सवा: 1.25, dedh: 1.5, डेढ़: 1.5 };
const numberPattern = '(?:\\d+(?:\\.\\d+)?|' + Object.keys(numbers).join('|') + ')';

export function normalizeVoiceText(value) {
  return String(value || '').toLowerCase().replace(/[०-९٠-٩]/g, (char) => String(digits.indexOf(char) % 10)).replace(/[।,!?]/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
}
function numeric(value) { return /^\d/.test(value) ? Number(value) : numbers[value]; }

// Returns drafts only. No product, price, or sale is inferred by this parser.
export function parseVoiceCommand(text) {
  const normalized = normalizeVoiceText(text);
  if (!normalized) return { intent: 'CLARIFY', items: [], question: 'Speak or type an item.' };
  if (/^(नहीं|nahi|no)\b/.test(normalized) || /जगह|instead|हटा|remove/.test(normalized))
    return { intent: 'CORRECTION', items: [], question: 'Review the bill and edit or remove the item.' };
  const parts = normalized.split(/\s+(?:और|aur|and)\s+/);
  const items = parts.map((part) => {
    if (/रुपये वाला|रुपए वाला|rupee pack|rs pack/.test(part)) return { productText: part, inputType: 'variant', supported: false };
    const weight = part.match(new RegExp(`^(${numberPattern})\\s*(किलो|kg|kilogram|ग्राम|gram|g|पाव|pav)\\s+(.+)$`));
    if (weight) return { productText: weight[3], inputType: 'weight', quantity: numeric(weight[1]), unit: weight[2], supported: false };
    const amountFirst = part.match(new RegExp(`^(${numberPattern})\\s*(?:रुपये|रुपए|rs|₹)?\\s*(?:का|की|ke|ka|ki)\\s+(.+)$`));
    if (amountFirst) return { productText: amountFirst[2], inputType: 'amount', amountPaise: Math.round(numeric(amountFirst[1]) * 100), supported: false };
    const amountLast = part.match(new RegExp(`^(.+?)\\s+(${numberPattern})\\s*(?:का|की|ke|ka|ki)$`));
    if (amountLast) return { productText: amountLast[1], inputType: 'amount', amountPaise: Math.round(numeric(amountLast[2]) * 100), supported: false };
    const count = part.match(new RegExp(`^(${numberPattern})\\s+(.+)$`));
    if (count) return { productText: count[2], inputType: 'count', quantity: numeric(count[1]), supported: Number.isInteger(numeric(count[1])) };
    return { productText: part, inputType: 'count', quantity: 1, supported: true };
  });
  return { intent: 'ADD_ITEMS', items, question: null };
}

export function matchVoiceItem(item, products) {
  if (!item.supported || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000) return [];
  const needle = normalizeVoiceText(item.productText);
  return products.flatMap((product) => (product.variants || []).filter((variant) => variant.isActive && variant.stock >= item.quantity &&
    [product.name, `${product.name} ${variant.name}`, variant.sku, variant.barcode].some((value) => normalizeVoiceText(value) === needle))
    .map((variant) => ({ product, variant })));
}
