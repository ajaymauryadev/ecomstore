// Isolated UI fixture. These prices, customers and bills never reach the POS API.
export const demoProducts = [
  { id: 'jeera', en: 'Jeera', hi: 'जीरा', rate: 40000, kind: 'loose', presets: [['₹5', 'amount', 5], ['₹10', 'amount', 10], ['₹20', 'amount', 20]], tone: 'brown' },
  { id: 'haldi', en: 'Haldi', hi: 'हल्दी', rate: 24000, kind: 'loose', presets: [['₹5', 'amount', 5], ['₹10', 'amount', 10], ['₹20', 'amount', 20]], tone: 'yellow' },
  { id: 'sugar', en: 'Sugar', hi: 'चीनी', rate: 4500, kind: 'loose', presets: [['250g', 'weight', 250], ['500g', 'weight', 500], ['1kg', 'weight', 1000]], tone: 'white' },
  { id: 'besan', en: 'Besan', hi: 'बेसन', rate: 9000, kind: 'loose', presets: [['₹5', 'amount', 5], ['₹10', 'amount', 10], ['₹20', 'amount', 20]], tone: 'gold' },
  { id: 'rice', en: 'Rice', hi: 'चावल', rate: 6000, kind: 'loose', presets: [['250g', 'weight', 250], ['500g', 'weight', 500], ['1kg', 'weight', 1000]], tone: 'white' },
  { id: 'atta', en: 'Atta', hi: 'आटा', rate: 3500, kind: 'loose', presets: [['500g', 'weight', 500], ['1kg', 'weight', 1000], ['5kg', 'weight', 5000]], tone: 'cream' },
  { id: 'coriander', en: 'Coriander', hi: 'धनिया', rate: 20000, kind: 'loose', presets: [['₹5', 'amount', 5], ['₹10', 'amount', 10], ['₹20', 'amount', 20]], tone: 'green' },
  { id: 'chilli', en: 'Chilli', hi: 'मिर्च', rate: 30000, kind: 'loose', presets: [['₹5', 'amount', 5], ['₹10', 'amount', 10], ['₹20', 'amount', 20]], tone: 'red' },
  { id: 'milk', en: 'Milk', hi: 'दूध', rate: 3000, kind: 'pack', tone: 'blue' },
  { id: 'biscuit', en: 'Biscuit', hi: 'बिस्कुट', rate: 1000, kind: 'pack', tone: 'orange' },
  { id: 'salt', en: 'Salt', hi: 'नमक', rate: 2000, kind: 'pack', tone: 'white' },
  { id: 'soap', en: 'Soap', hi: 'साबुन', rate: 3500, kind: 'pack', tone: 'pink' },
];

export const demoCustomers = [{ id: 'one', name: 'Ramesh Kumar' }, { id: 'two', name: 'Seema Devi' }];
export const rupees = (minor) => `₹${(minor / 100).toFixed(2)}`;

export function quoteDemo(product, mode, value, unit = 'g') {
  const number = Number(value);
  if (!product || !Number.isFinite(number) || number <= 0 || number > 100000) return null;
  if (product.kind === 'pack') {
    if (mode !== 'pack' || !Number.isSafeInteger(number)) return null;
    return { productId: product.id, mode, quantity: number, grams: null, price: product.rate * number, label: `${number} pc` };
  }
  if (mode === 'amount') {
    const price = Math.round(number * 100);
    if (price <= 0) return null;
    const grams = price * 1000 / product.rate;
    return { productId: product.id, mode, quantity: number, grams, price, label: `${rupees(price)} worth · ${Number(grams.toFixed(2))}g` };
  }
  if (mode === 'weight' && (unit === 'g' || unit === 'kg')) {
    const grams = unit === 'kg' ? number * 1000 : number;
    const price = Math.round(product.rate * grams / 1000);
    if (price <= 0) return null;
    return { productId: product.id, mode, quantity: grams, grams, price, label: grams >= 1000 ? `${Number((grams / 1000).toFixed(3))}kg` : `${Number(grams.toFixed(2))}g` };
  }
  return null;
}

export const demoVoiceOrder = [
  ['jeera', 'amount', 5], ['haldi', 'amount', 10], ['sugar', 'weight', 600],
];
