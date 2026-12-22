// SK2-01 only: synthetic, local fixture. No production SKU, price, stock or payment is read or written.
export const products = [
  { id: 'jeera', name: 'Jeera', aliases: ['जीरा', 'cumin'], kind: 'mass', ratePaise: 40000, stockBase: 10_000_000, barcode: '890000000001', category: 'Masale' },
  { id: 'haldi', name: 'Haldi', aliases: ['हल्दी', 'turmeric'], kind: 'mass', ratePaise: 20000, stockBase: 5_000_000, barcode: '890000000002', category: 'Masale' },
  { id: 'sugar', name: 'Sugar', aliases: ['चीनी', 'cheeni', 'chini'], kind: 'mass', ratePaise: 4500, stockBase: 20_000_000, barcode: '890000000003', category: 'Ration' },
  { id: 'oil', name: 'Oil', aliases: ['तेल', 'tel'], kind: 'volume', ratePaise: 12000, stockBase: 8_000, barcode: '890000000004', category: 'Ration' },
  { id: 'biscuit', name: 'Biscuit ₹10 pack', aliases: ['बिस्कुट', 'biscuit'], kind: 'pack', ratePaise: 1000, stockBase: 24, barcode: '890000000005', category: 'Pack' },
  { id: 'soap', name: 'Soap', aliases: ['साबुन', 'sabun'], kind: 'piece', ratePaise: 2500, stockBase: 12, barcode: '890000000006', category: 'Pack' },
];

export const pinned = [
  { productId: 'jeera', request: { mode: 'amount', value: 5, unit: '₹' }, label: 'Jeera · ₹5' },
  { productId: 'haldi', request: { mode: 'amount', value: 10, unit: '₹' }, label: 'Haldi · ₹10' },
  { productId: 'sugar', request: { mode: 'weight', value: 600, unit: 'g' }, label: 'Sugar · 600g' },
  { productId: 'biscuit', request: { mode: 'pack', value: 2, unit: 'pack' }, label: 'Biscuit · 2 packs' },
];

export const productById = (id) => products.find((product) => product.id === id);
export const money = (paise) => `₹${(paise / 100).toFixed(2)}`;
export const baseLabel = (product, base) => product.kind === 'mass'
  ? `${(base / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 })}g`
  : product.kind === 'volume' ? `${base}mL` : `${base} ${product.kind === 'pack' ? 'pack' : 'pc'}`;

// Prototype arithmetic only. The production server has no measured-quantity contract yet.
export function quoteLine(product, request) {
  if (!product) return { error: 'Choose a catalog product.' };
  const value = Number(request?.value);
  if (!Number.isFinite(value) || value <= 0 || value > 1_000_000) return { error: 'Enter a positive value within the demo range.' };
  const mode = request?.mode;
  let base;
  let paise;
  let estimated = false;
  if (mode === 'amount') {
    if (!['mass', 'volume'].includes(product.kind) || request.unit !== '₹') return { error: 'Choose an amount-based loose product.' };
    paise = Math.round(value * 100);
    if (!Number.isSafeInteger(paise) || paise < 1) return { error: 'Amount is too small.' };
    base = Math.round((paise * (product.kind === 'mass' ? 1_000_000 : 1_000)) / product.ratePaise);
    estimated = true;
  } else if (mode === 'weight' && product.kind === 'mass') {
    base = Math.round(value * (request.unit === 'kg' ? 1_000_000 : request.unit === 'g' ? 1000 : 0));
    paise = Math.round(product.ratePaise * base / 1_000_000);
  } else if (mode === 'volume' && product.kind === 'volume') {
    base = Math.round(value * (request.unit === 'L' ? 1000 : request.unit === 'mL' ? 1 : 0));
    paise = Math.round(product.ratePaise * base / 1000);
  } else if ((mode === 'pack' && product.kind === 'pack') || (mode === 'piece' && product.kind === 'piece')) {
    if (!Number.isSafeInteger(value)) return { error: 'Whole packs or pieces only.' };
    base = value;
    paise = product.ratePaise * value;
  } else return { error: 'This unit does not match this product.' };
  if (!Number.isSafeInteger(base) || base <= 0 || !Number.isSafeInteger(paise) || paise <= 0) return { error: 'Value is outside the supported demo precision.' };
  if (base > product.stockBase) return { error: `Only ${baseLabel(product, product.stockBase)} is in the synthetic catalog.` };
  return { productId: product.id, request: { ...request, value }, base, paise, estimated };
}

export function parseDemoText(input) {
  const text = String(input || '').toLowerCase().trim();
  const matches = products.filter((p) => [p.name, ...p.aliases].some((term) => text.includes(term.toLowerCase())));
  if (matches.length !== 1) return { error: 'Choose one exact product from the catalog.' };
  const product = matches[0];
  const number = text.match(/\d+(?:\.\d+)?/);
  if (!number) return { error: 'Say or type an explicit number and unit.' };
  const value = Number(number[0]);
  if (/(gram|\bg\b|ग्राम)/.test(text)) return quoteLine(product, { mode: 'weight', value, unit: 'g' });
  if (/(kg|किलो)/.test(text)) return quoteLine(product, { mode: 'weight', value, unit: 'kg' });
  if (/(ml|मिली)/.test(text)) return quoteLine(product, { mode: 'volume', value, unit: 'mL' });
  if (/(litre|liter|लीटर|\bl\b)/.test(text)) return quoteLine(product, { mode: 'volume', value, unit: 'L' });
  if (/(₹|rs|rupee|रुप|\bka\b|\bke\b|का|की)/.test(text)) return quoteLine(product, { mode: 'amount', value, unit: '₹' });
  if (/(pack|पैकेट)/.test(text)) return quoteLine(product, { mode: 'pack', value, unit: 'pack' });
  if (/(piece|pc|पीस)/.test(text)) return quoteLine(product, { mode: 'piece', value, unit: 'pc' });
  return { error: 'Unit is unclear. Choose ₹, weight, volume, pack or piece.' };
}
