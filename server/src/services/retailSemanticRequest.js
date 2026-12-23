import { normalizeCommand, parseRetailNumber } from './retailCommand.parser.js';
import { catalogMatches, resolveCandidates } from './retailRetrieval.js';

/** @typedef {'add'|'other'|'unknown'} SemanticOperation */
/** @typedef {'count'|'rupees'|'weight'|'volume'|'none'} SemanticMeasure */
/** @typedef {{operation:SemanticOperation,productConcept:string,spokenProduct:string,numberSpan:string,
 * measure:SemanticMeasure,unit:string,packType:string,packSizeNumberSpan:string,packSizeUnit:string,
 * brand:string,singularEvidence:string,missingFields:string[],uncertainFields:string[]}} SemanticRequest */

const fields = new Set(['operation', 'productConcept', 'spokenProduct', 'numberSpan', 'measure',
  'unit', 'packType', 'packSizeNumberSpan', 'packSizeUnit', 'brand', 'singularEvidence']);
const exact = (text, span) => span && (' ' + normalizeCommand(text) + ' ').includes(' ' + normalizeCommand(span) + ' ');
const units = { kg: ['mass', 'kg'], kilo: ['mass', 'kg'], kilogram: ['mass', 'kg'], 'किलो': ['mass', 'kg'],
  g: ['mass', 'gram'], gram: ['mass', 'gram'], grams: ['mass', 'gram'], 'ग्राम': ['mass', 'gram'],
  ml: ['volume', 'mL'], 'मिलीलीटर': ['volume', 'mL'], liter: ['volume', 'liter'],
  litre: ['volume', 'liter'], l: ['volume', 'liter'], 'लीटर': ['volume', 'liter'] };
const packs = { pack: 'packet', packs: 'packet', packet: 'packet', packets: 'packet', 'पैकेट': 'packet',
  piece: 'piece', pieces: 'piece', pc: 'piece', pcs: 'piece', 'पीस': 'piece' };
const fail = question => ({ status: 'clarify', question: 'बिल नहीं बदला। ' + question });

export function semanticClarification(raw, request) {
  if (request?.operation === 'other') return { status: 'no_action' };
  const product = request?.spokenProduct && exact(raw, request.spokenProduct) ? request.spokenProduct : '';
  if (!product) return fail('कौन सा सामान और कितनी मात्रा चाहिए?');
  if (request?.missingFields?.includes('numberSpan') || request?.uncertainFields?.includes('numberSpan'))
    return fail(`“${product}” कितने रुपये, पैकेट या किस माप में चाहिए?`);
  return fail(`“${product}” की मात्रा या पैक साफ़ बताइए।`);
}

export function bindSemanticRequest(raw, request, products) {
  const text = String(raw || '');
  if (!request || Object.keys(request).sort().join() !==
      [...fields, 'missingFields', 'uncertainFields'].sort().join() ||
      ![...fields].every(field => typeof request[field] === 'string') ||
      !Array.isArray(request.missingFields) || !Array.isArray(request.uncertainFields) ||
      [...request.missingFields, ...request.uncertainFields].some(field => !fields.has(field)) ||
      products.length > 10000 || text.length > 500) return fail('सामान और मात्रा साफ़ बताइए।');
  if (request.operation !== 'add') return null;
  if (!request.spokenProduct || request.spokenProduct.length > 100 || !exact(text, request.spokenProduct))
    return fail('कौन सा सामान जोड़ना है?');
  if (request.uncertainFields.length) return semanticClarification(text, request);
  if (request.missingFields.includes('productConcept') || request.missingFields.includes('spokenProduct'))
    return fail('कौन सा सामान जोड़ना है?');
  if (request.missingFields.includes('numberSpan') && request.measure !== 'none')
    return fail('कितनी मात्रा चाहिए?');
  if (request.missingFields.includes('unit') && ['rupees', 'weight', 'volume'].includes(request.measure))
    return fail('माप की इकाई बताइए।');
  const concept = request.productConcept.trim();
  if (!concept || concept.length > 100 || request.brand && !exact(text, request.brand) ||
      request.packType && !exact(text, request.packType)) return fail('सामान का नाम साफ़ बताइए।');
  if (/[?？]/u.test(text) || /(?:^|\s)(?:नहीं|मत|nahi|nahin|not|don't|remove|delete|हटाओ|निकालो|payment|भुगतान|cash|कैश|upi)(?:\s|$)/iu.test(text))
    return fail('बदलाव साफ़ बताइए।');
  const number = request.numberSpan && exact(text, request.numberSpan) ?
    parseRetailNumber(normalizeCommand(request.numberSpan)) : undefined;
  const sizeNumber = request.packSizeNumberSpan && exact(text, request.packSizeNumberSpan) ?
    parseRetailNumber(normalizeCommand(request.packSizeNumberSpan)) : undefined;
  if (request.numberSpan && !Number.isFinite(number) || request.packSizeNumberSpan && !Number.isFinite(sizeNumber))
    return fail('कितनी मात्रा चाहिए?');
  // Every spoken numeric token must be accounted for by the amount or pack size.
  const tokens = normalizeCommand(text).split(/[^\p{L}\p{M}\p{N}.]+/u);
  const spokenNumbers = tokens.filter((token, index) => Number.isFinite(parseRetailNumber(token)) &&
    !(token === 'do' || token === 'दो') || Number.isFinite(parseRetailNumber(token)) &&
    !['kar', 'कर', 'de', 'दे', 'add', 'जोड़', 'डाल'].includes(tokens[index - 1]));
  const claimedNumbers = [request.numberSpan, request.packSizeNumberSpan].filter(Boolean).map(normalizeCommand);
  if (spokenNumbers.length !== claimedNumbers.length ||
      spokenNumbers.some((token, index) => !claimedNumbers.includes(token) ||
        spokenNumbers.slice(0, index).filter(other => other === token).length >=
        claimedNumbers.filter(other => other === token).length)) return fail('संख्या साफ़ नहीं है।');
  let item;
  if (request.measure === 'count' || request.measure === 'none') {
    const quantity = request.measure === 'count' ? number :
      request.singularEvidence && exact(text, request.singularEvidence) ? 1 : undefined;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000 ||
        request.measure === 'none' && (request.numberSpan || !request.singularEvidence))
      return fail('कितने पैकेट या पीस चाहिए?');
    item = { kind: 'count', quantity, productText: request.spokenProduct };
  } else if (request.measure === 'rupees') {
    if (!Number.isFinite(number) || number <= 0 || number > 1000000 ||
        !['rs', 'rupees', 'rupaye', 'रुपये', 'रुपए', '₹', 'ka', 'ke', 'ki', 'का', 'के', 'की'].includes(request.unit) ||
        ['ka', 'ke', 'ki', 'का', 'के', 'की'].includes(request.unit) &&
        /(?:^|\s)(?:packets?|packs?|pieces?|पीस|पैकेट)(?:\s|$)/iu.test(text))
      return fail('कितने रुपये का सामान चाहिए?');
    item = { kind: 'amount', amountMinor: Math.round(number * 100), productText: request.spokenProduct };
  } else if (['weight', 'volume'].includes(request.measure)) {
    const unit = units[normalizeCommand(request.unit)];
    if (!Number.isFinite(number) || number <= 0 || number > 1000000 ||
        !unit || unit[0] !== (request.measure === 'weight' ? 'mass' : 'volume'))
      return fail(request.measure === 'weight' ? 'कितना वज़न चाहिए?' : 'कितनी मात्रा चाहिए?');
    item = { kind: 'measured', quantity: number, dimension: unit[0], unit: unit[1],
      productText: request.spokenProduct };
  } else return fail('कितनी मात्रा चाहिए?');
  if (request.packSizeNumberSpan || request.packSizeUnit) {
    const unit = units[normalizeCommand(request.packSizeUnit)];
    if (!Number.isFinite(sizeNumber) || sizeNumber <= 0 || !unit || item.kind !== 'count')
      return fail('पैक का साइज़ साफ़ बताइए।');
    item.sizeHint = { quantity: sizeNumber, unit: unit[1] };
  }
  if (request.unit && request.unit !== '₹' && !exact(text, request.unit))
    return fail('माप की इकाई साफ़ नहीं है।');
  if (request.unit === '₹' && !text.includes('₹')) return fail('रकम साफ़ नहीं है।');
  if (request.packSizeUnit && !exact(text, request.packSizeUnit))
    return fail('पैक का साइज़ साफ़ बताइए।');
  const spokenMeasureUnits = normalizeCommand(text).split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(token => units[token]);
  if (item.kind === 'count' && spokenMeasureUnits.some(unit =>
    unit !== normalizeCommand(request.packSizeUnit))) return fail('माप की इकाई साफ़ नहीं है।');
  if (item.kind === 'count' && /(?:^|\s)(?:packets?|packs?|pieces?|पीस|पैकेट)(?:\s|$)/iu.test(text) &&
      !request.packType && !request.unit) return fail('पैक या पीस बताइए।');
  // The provider proposes a concept, never a catalog ID. Both the spoken name and
  // concept are searched only in this tenant's active catalog.
  const searches = [request.spokenProduct, concept].filter((term, index, all) =>
    all.findIndex(other => normalizeCommand(other) === normalizeCommand(term)) === index);
  let matches = [];
  for (const term of searches) {
    const [rows] = catalogMatches([{ ...item, productText: term }], products);
    if (rows.length && rows[0].score <= 1) { matches = rows; break; }
  }
  matches = matches.filter(row => {
    const product = products.find(entry => String(entry._id) === row.productId);
    const variant = product?.variants.find(entry => String(entry._id) === row.id);
    if (!variant || variant.isActive === false) return false;
    if (item.kind === 'count') return !variant.measurement && (!item.sizeHint ||
      variant.packageContent?.dimension === (['kg', 'gram'].includes(item.sizeHint.unit) ? 'mass' : 'volume'));
    return variant.measurement?.dimension === (item.kind === 'measured' ? item.dimension : variant.measurement?.dimension);
  });
  if (request.brand) matches = matches.filter(row => {
    const product = products.find(entry => String(entry._id) === row.productId);
    return normalizeCommand(product?.brand) === normalizeCommand(request.brand);
  });
  const packType = request.packType || item.kind === 'count' && request.unit || '';
  if (item.kind === 'count' && request.packType && request.unit &&
      (packs[normalizeCommand(request.packType)] || normalizeCommand(request.packType)) !==
      (packs[normalizeCommand(request.unit)] || normalizeCommand(request.unit)))
    return fail('पैक की इकाई साफ़ नहीं है।');
  if (packType) matches = matches.filter(row => {
    const product = products.find(entry => String(entry._id) === row.productId);
    const variant = product?.variants.find(entry => String(entry._id) === row.id);
    const pack = packs[normalizeCommand(packType)] || normalizeCommand(packType);
    return (packs[normalizeCommand(variant?.unit)] || normalizeCommand(variant?.unit)) === pack ||
      normalizeCommand(variant?.name).split(' ').some(word => (packs[word] || word) === pack);
  });
  if (item.kind === 'count' && !request.numberSpan && matches.length !== 1)
    return fail('कौन सा पैक और कितने चाहिए?');
  const selected = resolveCandidates(matches);
  if (selected.status === 'ambiguous') return fail(`${request.spokenProduct} का कौन सा पैक चाहिए?`);
  if (!selected.candidate) return fail(`“${request.spokenProduct}” का उपयुक्त सामान नहीं मिला।`);
  return { status: 'proposal', evidence: text, semanticRequest: request,
    action: { kind: 'add_items', targetName: 'context', items: [item],
      resolvedItems: [{ productId: selected.candidate.productId, variantId: selected.candidate.id }],
      modelSelected: true, semanticBound: true } };
}
