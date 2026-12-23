import { expect, test } from 'vitest';
import { bindSemanticRequest, semanticClarification } from '../src/services/retailSemanticRequest.js';

const products = [
  { _id: 'tea', name: 'Orbit Tea', brand: 'Orbit', aliases: ['ओरबिट चाय'], variants: [
    { _id: 'tea-pack', name: 'Packet', unit: 'packet', isActive: true,
      packageContent: { dimension: 'mass', quantityBase: 500000 } },
  ] },
  { _id: 'soap', name: 'River Soap', variants: [{ _id: 'soap-pack', name: 'Packet', unit: 'packet', isActive: true }] },
  { _id: 'grain', name: 'Harbor Grain', variants: [{ _id: 'grain-loose', name: 'Loose', isActive: true,
    measurement: { dimension: 'mass' } }] },
];
const request = (changes = {}) => ({ operation: 'add', productConcept: 'Orbit Tea', spokenProduct: 'Orbit Tea',
  numberSpan: '1', measure: 'count', unit: '', packType: 'packet', packSizeNumberSpan: '',
  packSizeUnit: '', brand: '', singularEvidence: '', missingFields: [], uncertainFields: [], ...changes });

test.each([
  ['1 packet Orbit Tea', { numberSpan: '1' }, 1],
  ['Orbit Tea ka 1 packet', { numberSpan: '1' }, 1],
  ['Orbit Tea ke 2 packet', { numberSpan: '2' }, 2],
  ['ओरबिट चाय के दो पैकेट', { spokenProduct: 'ओरबिट चाय', numberSpan: 'दो',
    packType: 'पैकेट' }, 2],
  ['packet wala Orbit Tea', { numberSpan: '', measure: 'none', singularEvidence: 'packet wala' }, 1],
])('binds %s to one tenant catalog variant and server count', (text, fields, quantity) => {
  const result = bindSemanticRequest(text, request(fields), products);
  expect(result).toMatchObject({ status: 'proposal', action: { kind: 'add_items',
    items: [{ kind: 'count', quantity }], resolvedItems: [{ productId: 'tea', variantId: 'tea-pack' }] } });
});

test('new products use the same semantic contract without source changes', () => {
  const result = bindSemanticRequest('River Soap ke 3 packet', request({ productConcept: 'River Soap',
    spokenProduct: 'River Soap', numberSpan: '3' }), products);
  expect(result.action.resolvedItems).toEqual([{ productId: 'soap', variantId: 'soap-pack' }]);
  expect(result.action.items[0].quantity).toBe(3);
});

test('wrong number, invented unit and loose quantity abstain', () => {
  expect(bindSemanticRequest('Orbit Tea ke 2 packet', request(), products).status).toBe('clarify');
  expect(bindSemanticRequest('500 ml Harbor Grain', request({ productConcept: 'Harbor Grain',
    spokenProduct: 'Harbor Grain', numberSpan: '500', measure: 'weight', unit: 'gram', packType: '' }), products).status)
    .toBe('clarify');
  expect(bindSemanticRequest('Harbor Grain', request({ productConcept: 'Harbor Grain', spokenProduct: 'Harbor Grain',
    numberSpan: '', measure: 'none', packType: '', singularEvidence: 'Harbor Grain' }), products).status).toBe('clarify');
});

test('pack size must match dimension and ambiguity asks for the variant', () => {
  const sized = request({ numberSpan: '2', packSizeNumberSpan: '500', packSizeUnit: 'gram' });
  expect(bindSemanticRequest('2 packet Orbit Tea 500 gram', sized, products).action.items[0].sizeHint)
    .toEqual({ quantity: 500, unit: 'gram' });
  const volume = structuredClone(products);
  volume[0].variants[0].packageContent.dimension = 'volume';
  expect(bindSemanticRequest('2 packet Orbit Tea 500 gram', sized, volume).status).toBe('clarify');
  const variants = structuredClone(products);
  variants[0].variants.push({ _id: 'tea-pack-2', name: 'Packet', unit: 'packet', isActive: true });
  expect(bindSemanticRequest('1 packet Orbit Tea', request(), variants).question).toContain('कौन सा पैक');
  expect(bindSemanticRequest('1 packet Orbit Tea', request({ packType: '', unit: 'packet' }), products)
    .action.resolvedItems[0].variantId).toBe('tea-pack');
  const bottles = structuredClone(products);
  bottles[0].variants[0].name = 'Bottle';
  bottles[0].variants[0].unit = 'piece';
  expect(bindSemanticRequest('1 packet Orbit Tea', request({ packType: '', unit: 'packet' }), bottles).status)
    .toBe('clarify');
});

test('uncertain meaning and brand disagreement never select a catalog ID', () => {
  expect(bindSemanticRequest('1 packet Orbit Tea', request({ uncertainFields: ['measure'] }), products).status).toBe('clarify');
  expect(bindSemanticRequest('1 packet Orbit Tea', request({ brand: 'Other' }), products).status).toBe('clarify');
  expect(bindSemanticRequest('1 packet Orbit Tea', request(), products.slice(1)).status).toBe('clarify');
  expect(semanticClarification('Orbit Tea kitna?', request({ operation: 'unknown', numberSpan: '',
    missingFields: ['numberSpan'] })).question).toContain('Orbit Tea');
  expect(semanticClarification('Orbit Tea mat jodo', request({ operation: 'other' })).status).toBe('no_action');
});
