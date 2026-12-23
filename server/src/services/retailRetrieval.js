import { normalizeCommand } from './retailCommand.parser.js';

const norm = (text) => normalizeCommand(text).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
const consonants = { क: 'k', ख: 'kh', ग: 'g', घ: 'gh', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh',
  ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', ण: 'n',
  प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh',
  ष: 'sh', स: 's', ह: 'h', क़: 'q', ख़: 'kh', ग़: 'g', ज़: 'z', फ़: 'f' };
const matras = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e',
  'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', 'ँ': 'n' };
const vowels = { अ: 'a', आ: 'a', इ: 'i', ई: 'i', उ: 'u', ऊ: 'u', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au' };
const productMatras = { ...matras, 'ॉ': 'o', 'ॅ': 'e' };
function romanizeWord(word, product = false) {
  if (!/[\u0900-\u097f]/u.test(word)) return word.replace(/ee/g, 'i').replace(/oo/g, 'u');
  const signs = product ? productMatras : matras;
  let output = '';
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i + 1] === '़' ? chars[i] + chars[++i] : chars[i];
    if (consonants[char]) {
      output += consonants[char];
      if (chars[i + 1] === '्') i += 1;
      else if (signs[chars[i + 1]]) output += signs[chars[++i]];
      // Preserve the initial vowel of short words such as रस्क. An internal
      // consonant before a cluster can instead close the preceding syllable.
      else if (i < chars.length - 1 && (!product || i === 0 || chars[i + 2] !== '्')) output += 'a';
    } else output += vowels[char] || signs[char] || char;
  }
  return output;
}
const soundCache = new Map();
const hasDevanagari = (text) => /[\u0900-\u097f]/u.test(text);
const phonetic = (text) => {
  const key = norm(text);
  if (soundCache.has(key)) return soundCache.get(key);
  const sound = key.split(' ').map(word => romanizeWord(word, true)).join(' ')
    .replace(/([a-z])\1+/g, '$1').replace(/w/g, 'v').replace(/ph/g, 'f').replace(/z/g, 'j');
  if (soundCache.size >= 2048) soundCache.delete(soundCache.keys().next().value);
  soundCache.set(key, sound);
  return sound;
};
function distance(a, b) {
  if (Math.abs(a.length - b.length) > 3) return 4;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(next[j - 1] + 1, row[j] + 1,
      row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
// English loan words can be transcribed as a compound, separate words or a hyphenated label.
// Word-final English "ic" and "ick" both sound like "ik". Apply this before
// joining tokens so a following word cannot change the consonant.
const joinedSound = sound => sound.replace(/ic(?= |$)/g, 'ik').replace(/ /g, '').replace(/ck/g, 'k');
function soundDistance(spoken, term) {
  if (term.length < 4) return 4;
  if (spoken.length >= 6 && term.length >= 6 && spoken[0] === term[0] && !/\d/.test(spoken + term) &&
      distance(joinedSound(spoken), joinedSound(term)) <= 1) return 1;
  return Math.max(1, distance(spoken, term));
}
const sizeBase = (hint) => hint.unit === 'kg' ? hint.quantity * 1e6 : hint.unit === 'gram' ? hint.quantity * 1000 :
  hint.unit === 'liter' ? hint.quantity * 1000 : hint.quantity;
const eligible = (variant, item) => variant.isActive !== false && (!item.sizeHint ||
  variant.packageContent?.quantityBase === sizeBase(item.sizeHint) &&
  variant.packageContent?.dimension === (['kg', 'gram'].includes(item.sizeHint.unit) ? 'mass' : 'volume'));
const fitsSale = (variant, item) => item.kind === 'count' ? !variant.measurement :
  item.kind === 'amount' ? !!variant.measurement :
    item.kind === 'measured' ? variant.measurement?.dimension === item.dimension : true;
const candidate = (product, variant, score) => ({ id: String(variant._id), productId: String(product._id),
  name: product.name, variant: variant.name, score });

// Common spoken names may be used only when this store explicitly labels the
// product as चीनी. An exact catalog name always takes precedence.
const sugarNames = new Set(['शक्कर', 'सक्कर', 'shakkar', 'sakkar', 'शुगर', 'chini', 'cheeni']);

// Search all spoken names in one tenant-local pass before doing any edit-distance work.
// A translated name can only match a product label or an explicit store alias.
export function exactCatalogMatches(items, products, translations = null) {
  const matches = items.map(() => ({ exactIds: [], compatible: [], other: [] }));
  const keys = new Map();
  items.forEach((item, index) => {
    for (const term of translations ? translations.get(item.productText) || [] : [item.productText]) {
      const key = norm(term);
      if (!key || key.length > 100) continue;
      if (!keys.has(key)) keys.set(key, new Set());
      keys.get(key).add(index);
    }
  });
  for (const product of products.slice(0, 10000)) {
    if (product.isActive === false) continue;
    const indices = new Set();
    for (const term of [product.name, ...(product.aliases || [])]) {
      for (const i of keys.get(norm(term)) || []) indices.add(i);
    }
    for (const variant of (product.variants || []).slice(0, 100)) {
      if (!translations) {
        for (const id of [variant.sku, variant.barcode].filter(Boolean)) {
          for (const i of keys.get(norm(id)) || []) {
            const ids = matches[i].exactIds;
            if (ids.length < 5 && eligible(variant, items[i]) && !ids.some(row => row.id === String(variant._id)))
              ids.push(candidate(product, variant, 0));
          }
        }
      }
      for (const i of indices) {
        const item = items[i];
        if (!eligible(variant, item)) continue;
        const list = fitsSale(variant, item) ? matches[i].compatible : matches[i].other;
        if (list.length < 5) list.push(candidate(product, variant, 1));
      }
    }
  }
  return matches.map(({ exactIds, compatible, other }) =>
    exactIds.length ? exactIds : compatible.length ? compatible : other);
}

export function catalogMatches(items, products) {
  return exactCatalogMatches(items, products).map((found, i) =>
    found.length ? found : productCandidates(items[i], products));
}

// A pronoun can refer to the whole bill instead of the last line. Look for a
// separately spoken label before asking the line-reference model to edit it.
export function explicitSpokenProduct(text, products) {
  const words = norm(text).split(' ');
  const sounds = words.map(phonetic);
  const phrase = ' ' + sounds.join(' ') + ' ';
  const spans = new Set();
  for (const product of products) {
    if (product.isActive === false) continue;
    for (const label of [product.name, ...(product.aliases || [])]) {
      const sound = phonetic(label);
      if (sound.length < 4 || !phrase.includes(' ' + sound + ' ')) continue;
      const index = sounds.findIndex((_, i) => sounds.slice(i, i + sound.split(' ').length).join(' ') === sound);
      if (index >= 0) spans.add(words.slice(index, index + sound.split(' ').length).join(' '));
      if (spans.size > 1) return null;
    }
  }
  return [...spans][0];
}

// Extra speech evidence may corroborate one weak label, never a SKU, variant
// description, brand-only match or a tie between products.
export function weakSpokenMatch(item, rows, products) {
  if (rows.length !== 1 || rows[0].score !== 2 || /\p{N}/u.test(item.productText)) return null;
  const row = rows[0];
  const product = products.find(p => String(p._id) === row.productId);
  const variant = product?.variants.find(v => String(v._id) === row.id);
  if (!variant || !fitsSale(variant, item)) return null;
  const sound = joinedSound(phonetic(item.productText));
  if (sound.length < 4) return null;
  const labels = [product.name, ...(product.aliases || [])].filter(label => {
    const term = joinedSound(phonetic(label));
    return term.length >= 4 && sound[0] === term[0] && !/\p{N}/u.test(term) && distance(sound, term) <= 2;
  });
  return labels.length ? { row, labels } : null;
}

/** Candidate IDs only. Catalog text is data and never supplies instructions. */
export function productCandidates(item, products, { semantic = () => [], labelsOnly = false } = {}) {
  const needle = norm(item.productText);
  if (!needle || needle.length > 100) return [];
  const spoken = phonetic(needle);
  const spokenHindi = hasDevanagari(needle);
  const candidates = [];
  for (const product of products.slice(0, 10000)) {
    if (product.isActive === false) continue;
    const variants = (product.variants || []).slice(0, 100).filter(variant => eligible(variant, item));
    const compatible = variants.filter(variant => fitsSale(variant, item));
    for (const variant of compatible.length ? compatible : variants) {
      const exactIds = labelsOnly ? [] : [variant.sku, variant.barcode].filter(Boolean).map(norm);
      const labels = [product.name, ...(product.aliases || [])];
      if (!labelsOnly) labels.push(product.brand, variant.name, `${product.name} ${variant.name}`, `${product.brand || ''} ${product.name}`);
      const terms = labels.filter(Boolean).map(norm);
      let score = exactIds.includes(needle) ? 0 : terms.includes(needle) ? 1 :
        terms.some((term) => term.includes(needle) && needle.length >= 4) ? 2 :
          Math.min(4, ...terms.map((term) => term.length >= 4 && needle.length >= 4 &&
            hasDevanagari(term) === spokenHindi ? distance(needle, term) : 4));
      if (score > 1 && spoken.length >= 4) score = Math.min(score,
        ...terms.map(phonetic).map((term) => soundDistance(spoken, term)));
      if (labelsOnly && score > 2 && spoken.startsWith('sh') &&
          terms.some(term => distance(spoken.replace(/^sh/, 's'), phonetic(term)) <= 2)) score = 2;
      if (score <= 2) candidates.push(candidate(product, variant, score));
    }
  }
  const lexical = candidates.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, 5);
  if (lexical[0]?.score > 1 || !lexical.length) {
    if (sugarNames.has(needle)) {
      const labeled = products.filter(product => [product.name, ...(product.aliases || [])]
        .some(label => norm(label) === 'चीनी'));
      const [synonyms] = exactCatalogMatches([{ ...item, productText: 'चीनी' }], labeled);
      if (synonyms.length) return synonyms;
    }
  }
  if (lexical.length) return lexical;
  // The optional retriever must already enforce tenant isolation and returns IDs only.
  return semantic(needle).slice(0, 5).filter((entry) => typeof entry.id === 'string' && typeof entry.productId === 'string');
}

// A second recognition hypothesis can suggest a label, never an operation or quantity.
export function spokenCandidate(label, alternatives, products) {
  const item = { productText: label };
  const [exact] = exactCatalogMatches([item], products, new Map([[label, [label]]]));
  if (exact.length) return resolveCandidates(exact).candidate;
  const rows = productCandidates(item, products, { labelsOnly: true });
  const match = resolveCandidates(rows);
  if (match.candidate || rows[0]?.score === 1) return match.candidate;
  if (alternatives.length) {
    const [other] = exactCatalogMatches([item], products, new Map([[label, alternatives]]));
    if (other.length) return resolveCandidates(other).candidate;
  }
  // A sole near sound may be read back for a quantity, never used for a direct add.
  const sound = phonetic(label).replace(/^sh/, 's');
  if (rows.length === 1 && sound.length >= 4) {
    const name = phonetic(rows[0].name);
    if (name.length >= 5 && name[0] === sound[0] && name.endsWith(sound.slice(-2)) && distance(name, sound) <= 2) return rows[0];
  }
}

// Draft labels may be spoken in either script. Never use fuzzy product scoring
// or cross-script comparison to authorize a credit account.
export function namedDrafts(bills, name, customerId) {
  const needle = normalizeCommand(name);
  const spelling = text => text.split(' ').map(word => romanizeWord(word)).join(' ');
  return bills.filter(bill => {
    if (customerId && bill.udharCustomerId) return String(bill.udharCustomerId) === customerId;
    const label = normalizeCommand(bill.displayName);
    return label && (label === needle || hasDevanagari(needle) !== hasDevanagari(label) &&
      spelling(label) === spelling(needle));
  });
}

export function customerCandidates(name, customers) {
  const needle = norm(name);
  if (!needle) return [];
  return customers.map((customer) => ({ id: String(customer._id), name: customer.name,
    score: norm(customer.name) === needle ? 0 : distance(needle, norm(customer.name)) }))
    .filter((entry) => entry.score <= 2).sort((a, b) => a.score - b.score || a.name.localeCompare(b.name)).slice(0, 5);
}

export function resolveCandidates(candidates) {
  if (!candidates.length) return { status: 'missing' };
  if (candidates[0].score <= 1 && (candidates.length === 1 || candidates[1].score > candidates[0].score))
    return { status: 'resolved', candidate: candidates[0] };
  return { status: 'ambiguous', candidates };
}
