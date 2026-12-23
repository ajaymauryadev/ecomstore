import { afterEach, describe, expect, test, vi } from 'vitest';
import { interpretRetail } from '../src/services/retailUnderstanding.js';
import { customerCandidates, productCandidates, resolveCandidates } from '../src/services/retailRetrieval.js';
import { interpretWithProvider } from '../src/services/retailIntentProvider.js';

const cases = [
  ['5 ka jeera', { kind: 'add_items', items: [{ kind: 'amount', amountMinor: 500, productText: 'jeera' }] }],
  ['jeera add kar do 10 rupaye ka', { kind: 'add_items', targetName: 'context', items: [
    { kind: 'amount', amountMinor: 1000, productText: 'jeera' }] }],
  ['जीरा ऐड कर दो 10 रुपए का', { kind: 'add_items', targetName: 'context', items: [
    { kind: 'amount', amountMinor: 1000, productText: 'जीरा' }] }],
  ['10 ka jeera add kar do', { kind: 'add_items', targetName: 'context', items: [
    { kind: 'amount', amountMinor: 1000, productText: 'jeera' }] }],
  ['10 ka jeera, haldi 10 wala', { kind: 'add_items', targetName: 'context', items: [
    { kind: 'amount', amountMinor: 1000, productText: 'jeera' },
    { kind: 'amount', amountMinor: 1000, productText: 'haldi' }] }],
  ['दस का जीरा, हल्दी दस वाला', { kind: 'add_items', targetName: 'context', items: [
    { kind: 'amount', amountMinor: 1000, productText: 'जीरा' },
    { kind: 'amount', amountMinor: 1000, productText: 'हल्दी' }] }],
  ['900 rupaye ke chawal Jay ko', { kind: 'add_items', targetName: 'jay', items: [{ kind: 'amount', amountMinor: 90000, productText: 'chawal' }] }],
  ['Ajay ko 2 Amul aadha litre doodh aur 7 kilo chini', { kind: 'add_items', targetName: 'ajay',
    items: [{ kind: 'count', quantity: 2, productText: 'amul doodh', sizeHint: { quantity: .5, unit: 'liter' } },
      { kind: 'measured', quantity: 7, unit: 'kg', productText: 'chini' }] }],
  ['dedh kilo atta', { kind: 'add_items', items: [{ kind: 'measured', quantity: 1.5, unit: 'kg', productText: 'atta' }] }],
  ['chini 7 ki jagah 5 kilo', { kind: 'replace_item', productText: 'chini', previousQuantity: 7, quantity: 5 }],
  ['Ansh ko 5 kilo besan bill karo', { kind: 'add_items', targetName: 'ansh', items: [{ kind: 'measured', quantity: 5, productText: 'besan' }] }],
  ['500 cash mil gaye', { kind: 'payment_received', amountMinor: 50000, method: 'cash' }],
  ['100 cash mile', { kind: 'payment_received', amountMinor: 10000, method: 'cash' }],
  ['bill clear kardo', { kind: 'checkout_request', targetName: 'context' }],
  ['बिल से हल्दी निकाल दो', { kind: 'remove_item', productText: 'हल्दी' }],
  ['शोगर बिल से रिमूव कर दो', { kind: 'remove_item', productText: 'शोगर' }],
  ['जीरा 10 रुपये कर दो', { kind: 'set_item_quantity', productText: 'जीरा', quantity: 10, unit: 'रुपये' }],
  ['बिल पूरा करके पीडीएफ निकालो', { kind: 'checkout_request', targetName: 'context', downloadPdf: true }],
  ['पीडीएफ निकालो', { kind: 'receipt', downloadPdf: true }],
];

describe('Phase 05 interpretation', () => {
  test.each(['उधार मत करना', 'उधार कितना है', 'उधार नहीं कैश मिला है', 'क्या कैश मिला', 'pending payment?',
    'do not remove sugar', "don't finalize", 'चीनी मत डालना', '500 cash mile?', 'udhaar kitna hai',
    '20 nahi 30 nahi 40 ki chini', 'दस का जीरा हटा दो और बीस का बेसन जोड़ दो', 'remove rice and add sugar',
    '2 sugar aur payment baaki', 'bill cancel mat karna', 'उधार का बिल', 'if cash received'])(
    'unsafe or incomplete speech never dispatches or falls back: %s', (phrase) => {
      expect(interpretRetail(phrase)).toEqual({ status: 'no_action' });
    });
  test.each(['बीस नहीं तीस की चीनी', '20 nahi 30 ki चीनी', '२० नहीं, ३० रुपये की चीनी'])(
    'unambiguous correction uses only the replacement amount: %s', (phrase) => {
      expect(interpretRetail(phrase)).toMatchObject({ action: { kind: 'add_items', targetName: 'context',
        items: [{ kind: 'amount', amountMinor: 3000, productText: 'चीनी' }] } });
    });
  test('keeps credit, pending settlement and read-only inquiries distinct', () => {
    expect(interpretRetail('उधार कर दो').action.method).toBe('credit');
    expect(interpretRetail('बाकी रखो').action.method).toBe('counter');
    expect(interpretRetail('Ravi ka udhar kitna hai?').action.kind).toBe('customer_balance');
    expect(interpretRetail('कितना हुआ?').action.kind).toBe('get_bill_total');
    expect(interpretRetail('sugar price?').action.kind).toBe('lookup');
  });
  test.each(cases)('%s', (speech, action) => {
    expect(interpretRetail(speech)).toMatchObject({ status: 'proposal', action });
  });
  test('relative item uses a known recent line and never guesses one', () => {
    expect(interpretRetail('isme 2 aur')).toMatchObject({ status: 'clarify' });
    expect(interpretRetail('isme 2 aur', { recentItem: { lineId: 'line-1' } })).toMatchObject({
      status: 'proposal', action: { kind: 'add_relative', lineId: 'line-1', quantity: 2 } });
  });
  test('product-first amount stays on the current bill, not a customer bill', () => {
    expect(interpretRetail('haldi 10 wala')).toMatchObject({ status: 'proposal', action: {
      kind: 'add_items', targetName: 'context', items: [
        { kind: 'amount', amountMinor: 1000, productText: 'haldi' }] } });
    expect(interpretRetail('हल्दी 10 वाली')).toMatchObject({ status: 'proposal', action: {
      kind: 'add_items', targetName: 'context', items: [
        { kind: 'amount', amountMinor: 1000, productText: 'हल्दी' }] } });
  });
  test('spoken time marker and sentence ending do not become customer or product names', () => {
    expect(interpretRetail('अब दस की मिर्च है, एक दूध')).toMatchObject({ status: 'proposal', action: {
      kind: 'add_items', targetName: 'context', items: [
        { kind: 'amount', amountMinor: 1000, productText: 'मिर्च' },
        { kind: 'count', quantity: 1, productText: 'दूध' }] } });
    expect(interpretRetail('अब दस की मिर्च है?').status).toBe('no_action');
    expect(interpretRetail('राजो को दस की मिर्च है')).toMatchObject({ status: 'proposal', action: {
      kind: 'add_items', targetName: 'राजो', items: [
        { kind: 'amount', amountMinor: 1000, productText: 'मिर्च' }] } });
  });
  test('quick sale keeps a missing quantity contextual and bill bana do never implies payment', () => {
    const asked = interpretRetail('quick sale 2 biscuits aur salt', { billId: 'bill1', billVersion: 3 });
    expect(asked).toMatchObject({ status: 'clarify', pending: { kind: 'quantity', productText: 'salt' } });
    const pending = { ...asked.pending, billId: 'bill1', billVersion: 3, questionId: 'q1',
      expiresAt: new Date(Date.now() + 30000).toISOString() };
    expect(interpretRetail('1', { billId: 'bill1', billVersion: 3, pending })).toMatchObject({
      status: 'proposal', action: { kind: 'add_items', targetName: 'quick', items: [
        { productText: 'biscuits', quantity: 2 }, { productText: 'salt', quantity: 1 }] } });
    expect(interpretRetail('1', { billId: 'bill1', billVersion: 4, pending }).status).not.toBe('proposal');
    expect(interpretRetail('bill bana do')).toMatchObject({ status: 'proposal', action: { kind: 'finalize' } });
  });
  test('bill clear asks for payment; removing every item requires a different phrase', () => {
    expect(interpretRetail('bill clear karo')).toMatchObject({ action: { kind: 'checkout_request' } });
    expect(interpretRetail('payment baaki')).toMatchObject({ action: { kind: 'pending_payment' } });
    expect(interpretRetail('सब हटाओ')).toMatchObject({ action: { kind: 'clear_draft' } });
  });
  test('a damaged spoken rupee phrase requires an explicit confirmation', () => {
    expect(interpretRetail('बिस्रुके कि चीनी')).toMatchObject({ status: 'clarify',
      question: 'क्या ₹20 की चीनी जोड़ूँ?', pending: { kind: 'confirm', action: { kind: 'add_items',
        items: [{ amountMinor: 2000, productText: 'चीनी' }] } } });
    expect(interpretRetail('20 रुपये की चीनी')).toMatchObject({ status: 'proposal',
      action: { items: [{ amountMinor: 2000, productText: 'चीनी' }] } });
  });
  test('keeps add, replacement, removal, customer, payment and collection distinct', () => {
    expect(interpretRetail('Sugar ko 3 kilo karna hai').status).toBe('fallback');
    expect(interpretRetail('paune 2 kilo atta')).toMatchObject({ action: { kind: 'add_items', items: [{ quantity: 1.75 }] } });
    expect(interpretRetail('darjan ande')).toMatchObject({ action: { kind: 'add_items', items: [{ quantity: 12 }] } });
    expect(interpretRetail('chini hatao')).toMatchObject({ action: { kind: 'remove_item', productText: 'chini' } });
    expect(interpretRetail('Ajay ko customer banao')).toMatchObject({ action: { kind: 'assign_customer' } });
    expect(interpretRetail('Ajay ne purane 500 diye')).toMatchObject({ action: { kind: 'debt_collection', amountMinor: 50000 } });
    expect(interpretRetail('500 cash mil gaye').action.kind).toBe('payment_received');
  });
  test('bare acknowledgement is inert; choices are bound to question, bill and version', () => {
    const pending = { kind: 'choice', questionId: 'q1', question: 'Kaun sa?', billId: 'bill1', billVersion: 3,
      expiresAt: new Date(Date.now() + 30000).toISOString(), action: { kind: 'add_items' },
      candidates: [{ id: 'first' }, { id: 'second' }] };
    expect(interpretRetail('hmm')).toMatchObject({ status: 'no_action' });
    expect(interpretRetail('hmm', { billId: 'bill1', billVersion: 3, pending })).toMatchObject({ status: 'clarify' });
    expect(interpretRetail('doosra wala', { billId: 'bill1', billVersion: 3, pending })).toMatchObject({
      status: 'proposal', action: { selectedId: 'second', confirmedQuestionId: 'q1' } });
    expect(interpretRetail('nahi', { billId: 'bill1', billVersion: 3, pending })).toMatchObject({ status: 'rejected' });
    expect(interpretRetail('Ajay', { billId: 'bill1', billVersion: 3, pending: {
      ...pending, candidates: [{ id: 'first', name: 'Ajay' }, { id: 'second', name: 'Jay' }] } })).toMatchObject({
      status: 'proposal', action: { selectedId: 'first' } });
    expect(interpretRetail('doosra wala', { billId: 'bill1', billVersion: 4, pending }).status).not.toBe('proposal');
    expect(interpretRetail('लाल', { billId: 'bill1', billVersion: 3, pending: {
      ...pending, candidates: [{ id: 'red', name: 'लाल मिर्च' }, { id: 'green', name: 'हरी मिर्च' }] } })).toMatchObject({
      status: 'proposal', action: { selectedId: 'red' } });
    const confirm = { ...pending, kind: 'confirm', action: { kind: 'assign_customer', selectedId: 'first' } };
    expect(interpretRetail('hmm', { billId: 'bill1', billVersion: 3, pending: confirm })).toMatchObject({
      status: 'proposal', action: { selectedId: 'first', confirmedQuestionId: 'q1' } });
  });
  test('exact and verified aliases resolve, ambiguous variants and customer names stay uncertain', () => {
    const products = [{ _id: 'p1', name: 'Amul Milk', brand: 'Amul', aliases: ['Amul doodh'], variants: [
      { _id: 'v500', name: '500 ml', isActive: true, packageContent: { dimension: 'volume', quantityBase: 500 } },
      { _id: 'v1000', name: '1 litre', isActive: true, packageContent: { dimension: 'volume', quantityBase: 1000 } },
    ] }];
    expect(resolveCandidates(productCandidates({ productText: 'amul doodh', sizeHint: { quantity: .5, unit: 'liter' } }, products)))
      .toMatchObject({ status: 'resolved', candidate: { id: 'v500' } });
    expect(resolveCandidates(productCandidates({ productText: 'amul doodh' }, products)).status).toBe('ambiguous');
    expect(resolveCandidates(customerCandidates('jay', [{ _id: 'c1', name: 'Ajay' }, { _id: 'c2', name: 'Jay' }]))).toMatchObject({
      status: 'resolved', candidate: { id: 'c2' } });
    expect(resolveCandidates(customerCandidates('ajay', [{ _id: 'c1', name: 'Ajay' }, { _id: 'c2', name: 'Ajay' }])).status)
      .toBe('ambiguous');
  });
  test('spoken sugar names use only a unique tenant catalog चीनी label', () => {
    const sugar = { _id: 'sugar', name: 'Sugar', aliases: ['चीनी'], variants: [
      { _id: 'loose', name: 'Loose', measurement: { dimension: 'mass' } }] };
    const item = productText => ({ kind: 'amount', amountMinor: 2000, productText });
    for (const spoken of ['शक्कर', 'सक्कर', 'shakkar', 'sakkar'])
      expect(resolveCandidates(productCandidates(item(spoken), [sugar]))).toMatchObject({
        status: 'resolved', candidate: { productId: 'sugar', id: 'loose' } });
    expect(productCandidates(item('शक्कर'), [{ ...sugar, aliases: [] }])).toEqual([]);
    const named = { _id: 'named', name: 'शक्कर', variants: [{ _id: 'named-loose', name: 'Loose',
      measurement: { dimension: 'mass' } }] };
    expect(resolveCandidates(productCandidates(item('शक्कर'), [sugar, named])).candidate.productId).toBe('named');
    const second = { ...sugar, _id: 'second', variants: [{ ...sugar.variants[0], _id: 'second-loose' }] };
    expect(resolveCandidates(productCandidates(item('शक्कर'), [sugar, second])).status).toBe('ambiguous');
    sugar.variants[0].isActive = false;
    expect(productCandidates(item('शक्कर'), [sugar])).toEqual([]);
  });
  test('Hindi spelling drift and spoken English drift resolve only the catalog item', () => {
    const products = [
      { _id: 'jeera', name: 'Jeera', aliases: ['जीरा'], variants: [{ _id: 'j', name: 'Loose' }] },
      { _id: 'rusk', name: 'Rusk', variants: [{ _id: 'r', name: '1 piece' }] },
      { _id: 'besan', name: 'Besan', aliases: ['बेसन'], variants: [{ _id: 'b', name: 'Loose' }] },
      { _id: 'chilli', name: 'Chilli', aliases: ['मिर्च'], variants: [{ _id: 'c', name: 'Loose' }] },
    ];
    for (const spoken of ['जीरह', 'jeerah']) expect(resolveCandidates(productCandidates({ productText: spoken }, products)))
      .toMatchObject({ status: 'resolved', candidate: { productId: 'jeera' } });
    for (const spoken of ['रिस्क', 'risk', 'रस्क']) expect(resolveCandidates(productCandidates({ productText: spoken }, products)))
      .toMatchObject({ status: 'resolved', candidate: { productId: 'rusk' } });
    expect(productCandidates({ productText: 'की तरह दे' }, products)).toEqual([]);
  });
});

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
test.each(['राम को 4 किलो बेसन', 'राम के लिए चार किलो बेसन', 'राम के बिल में ४ किलो बेसन डाल दो',
  'चार किलो बेसन राम को', 'राम को 4 किलो बेसन ऐड कर दो'])('keeps a spoken customer separate in %s', text => {
  expect(interpretRetail(text)).toMatchObject({ status: 'proposal', action: { kind: 'add_items', targetName: 'राम',
    items: [{ productText: 'बेसन', kind: 'measured', quantity: 4, unit: 'kg' }] } });
});
test('a single named recipient can have multiple items but two recipients cannot share one add', () => {
  expect(interpretRetail('सीमा देवी को दो किलो बेसन 20 की चीनी').action).toMatchObject({ targetName: 'सीमा देवी',
    items: [{ quantity: 2, productText: 'बेसन' }, { amountMinor: 2000, productText: 'चीनी' }] });
  for (const text of ['राम को 4 किलो बेसन और सीमा को 1 किलो बेसन', 'राम को 4 किलो बेसन मत देना',
    'राम को 4 किलो बेसन और 500 cash', 'context ko 1 salt'])
    expect(interpretRetail(text).status).toBe('no_action');
  expect(interpretRetail('बेसन को 4 किलो कर दो').action.kind).toBe('set_item_quantity');
});
test('continuous quantities keep multiword names, decimals and pack sizes intact', () => {
  expect(interpretRetail('२० की चाय पत्ती 250 ग्राम लाल मिर्च 12.50 का नमक').action.items).toEqual([
    { kind: 'amount', amountMinor: 2000, productText: 'चाय पत्ती' },
    { kind: 'measured', dimension: 'mass', quantity: 250, unit: 'gram', productText: 'लाल मिर्च' },
    { kind: 'amount', amountMinor: 1250, productText: 'नमक' },
  ]);
  expect(interpretRetail('2 amul 500 ml milk').action.items).toEqual([
    { kind: 'count', quantity: 2, productText: 'amul milk', sizeHint: { quantity: 500, unit: 'mL' } },
  ]);
});
test.each(['10 का जीरा 20 की चीनी मत डालो', '10 का जीरा 20 की चीनी हटाओ', '10 का जीरा 20 की चीनी cash',
  '10 का 20 की चीनी', '10 का जीरा 20 की', '20 की चीनी '.repeat(13)])('refuses unsafe lists %s', phrase => {
  expect(interpretRetail(phrase).status).not.toBe('proposal');
});
test('common commands make no model or network call', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  for (const [speech] of cases) expect(interpretRetail(speech).status).toBe('proposal');
  expect(fetch).not.toHaveBeenCalled();
});
test('mocked OpenRouter fallback verifies model and validates exact spoken spans', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true'); vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/model'); vi.stubEnv('OPENROUTER_API_KEY', 'fixture-key');
  const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ id: 'fixture/model',
    supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) }).mockResolvedValueOnce({ ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ kind: 'add_amount',
      productSpan: 'jeera', numberSpan: '5' }) } }] }) });
  vi.stubGlobal('fetch', fetch);
  expect(await interpretWithProvider('5 ka jeera')).toMatchObject({ status: 'proposal', action: { kind: 'add_items' } });
  expect(fetch).toHaveBeenCalledTimes(2);
});
test('model cannot invent an item or number, or guess an amount from a bare count', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true'); vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/model2'); vi.stubEnv('OPENROUTER_API_KEY', 'fixture-key');
  const response = (kind, productSpan, numberSpan) => ({ ok: true, json: async () => ({ choices: [{ message: {
    content: JSON.stringify({ kind, productSpan, numberSpan }) } }] }) });
  const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ id: 'fixture/model2',
    supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) })
    .mockResolvedValueOnce(response('add_amount', 'jeera', '10'))
    .mockResolvedValueOnce(response('add_amount', 'haldi', '10'))
    .mockResolvedValueOnce(response('add_amount', 'jeera', '10'));
  vi.stubGlobal('fetch', fetch);
  expect(await interpretWithProvider('jeera dena 10 rupaye ka')).toMatchObject({ action: { items: [
    { kind: 'amount', productText: 'jeera', amountMinor: 1000 }] } });
  expect(await interpretWithProvider('jeera dena 10 rupaye ka')).toBeNull();
  expect(await interpretWithProvider('10 jeera')).toBeNull();
});
test('fallback removal and quantity edits require exact spoken product and amount spans', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true'); vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/voice-tools'); vi.stubEnv('OPENROUTER_API_KEY', 'fixture-key');
  const reply = (kind, productSpan, numberSpan = '') => ({ ok: true, json: async () => ({ choices: [{ message: {
    content: JSON.stringify({ kind, productSpan, numberSpan }) } }] }) });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{
    id: 'fixture/voice-tools', supported_parameters: ['structured_outputs', 'tools'],
    pricing: { prompt: '0', completion: '0' } }] }) })
    .mockResolvedValueOnce(reply('remove_item', 'haldi'))
    .mockResolvedValueOnce(reply('set_quantity', 'jeera', '3'))
    .mockResolvedValueOnce(reply('remove_item', 'sugar')));
  expect(await interpretWithProvider('bill mein se haldi nikalna hai')).toMatchObject({ action: {
    kind: 'remove_item', productText: 'haldi' } });
  expect(await interpretWithProvider('jeera ko 3 kilo karna hai')).toMatchObject({ action: {
    kind: 'set_item_quantity', productText: 'jeera', quantity: 3, unit: 'kilo' } });
  expect(await interpretWithProvider('haldi hata do')).toBeNull();
});
test('the model can select a removal from natural wording while preserving exact product evidence', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true'); vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/natural-action'); vi.stubEnv('OPENROUTER_API_KEY', 'fixture-key');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{
    id: 'fixture/natural-action', supported_parameters: ['structured_outputs', 'tools'],
    pricing: { prompt: '0', completion: '0' } }] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      kind: 'remove_item', productSpan: 'Sugar', numberSpan: '' }) } }] }) }));
  expect(await interpretWithProvider('Sugar is bill mein nahi chahiye')).toMatchObject({ status: 'proposal',
    action: { kind: 'remove_item', productText: 'Sugar', modelSelected: true } });
});
