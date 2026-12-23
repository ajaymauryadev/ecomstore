import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import voiceNotes from './fixtures/voice-notes/cases.json';

const fixture = vi.hoisted(() => ({ state: null, bills: [], products: [], customers: [], billFilter: null, productFilter: null }));
vi.mock('../src/models/RetailConversation.js', () => ({ default: class RetailConversation {
  constructor(values) { Object.assign(this, values); this.recentUtteranceIds = []; this.heldBillIds = []; }
  static async findOne() { return fixture.state; }
  async save() { fixture.state = this; }
} }));
vi.mock('../src/models/CounterBill.js', () => ({ default: { find(filter) {
  fixture.billFilter = filter;
  return { select() { return this; }, sort() { return this; }, limit() { return this; }, async lean() { return fixture.bills; } };
} } }));
vi.mock('../src/models/Product.js', () => ({ default: { find(filter) {
  fixture.productFilter = filter;
  return { select() { return this; }, limit() { return this; }, async lean() { return fixture.products; } };
} } }));
vi.mock('../src/models/UdharCustomer.js', () => ({ default: { find() { return { select() { return this; }, limit() { return this; }, async lean() { return fixture.customers; } }; } } }));
import { understandVoiceUtterance } from '../src/services/retailConversation.service.js';
import { withIntentBudget, interpretSpokenListWithProvider } from '../src/services/retailIntentProvider.js';

const base = { tenantId: 'store1', actorId: 'operator1', counterId: 'counter1',
  sessionId: '12345678-1234-1234-1234-123456789abc' };
const call = (n, text, alternatives) => understandVoiceUtterance({ ...base, utteranceId: `12345678-1234-1234-1234-${String(n).padStart(12, '0')}`, text, alternatives });

beforeEach(() => {
  fixture.state = null;
  fixture.customers = [];
  fixture.bills = [{ _id: 'bill1', version: 3, active: true, status: 'open', lines: [] }];
  fixture.products = [{ _id: 'p1', name: 'Amul Milk', aliases: ['amul doodh'], variants: [
    { _id: 'v500', name: '500 ml', isActive: true }, { _id: 'v1000', name: '1 litre', isActive: true },
  ] }];
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const loose = (name, ...aliases) => ({ _id: name, name, aliases, variants: [
  { _id: name + '-loose', name: 'Loose', measurement: { dimension: 'mass' } }] });

test('semantic single-item inference binds unfamiliar word order to the active tenant catalog', async () => {
  fixture.products = [{ _id: 'tea', name: 'Orbit Tea', aliases: [], variants: [
    { _id: 'pack', name: 'Packet', unit: 'packet', isActive: true },
    { _id: 'weight-pack', name: '1 kg', unit: 'kg', isActive: true }] }];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/semantic');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const answers = [
    { operation: 'add', productConcept: 'Orbit Tea', spokenProduct: 'Orbit Tea', numberSpan: '2',
      measure: 'count', unit: '', packType: 'packet', packSizeNumberSpan: '', packSizeUnit: '',
      brand: '', singularEvidence: '', missingFields: [], uncertainFields: [] },
    { operation: 'add', productConcept: 'Orbit Tea', spokenProduct: 'Orbit Tea', numberSpan: '9',
      measure: 'count', unit: '', packType: 'packet', packSizeNumberSpan: '', packSizeUnit: '',
      brand: '', singularEvidence: '', missingFields: [], uncertainFields: [] },
  ];
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'fixture/semantic',
      supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) };
    const payload = JSON.parse(options.body);
    requests.push(JSON.parse(payload.messages[1].content));
    const response = payload.response_format.json_schema.schema.properties.productConcept ? answers.shift() :
      { op: 'unknown', product: '', row: 0 };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(response) } }] }) };
  }));
  const good = await browserTurn(8801, 'Orbit Tea ke 2 packet');
  expect(good).toMatchObject({ status: 'proposal', context: { billId: 'bill1', billVersion: 3 },
    action: { kind: 'add_items', items: [{ quantity: 2 }],
      resolvedItems: [{ productId: 'tea', variantId: 'pack' }] } });
  expect(fixture.productFilter).toEqual({ tenantId: 'store1', isActive: true });
  fixture.state = null;
  const wrong = await browserTurn(8802, 'Orbit Tea ke 2 packet');
  expect(wrong.status).toBe('clarify');
  expect(wrong.action).toBeUndefined();
  expect(requests.some(entry => entry.text === 'Orbit Tea ke 2 packet')).toBe(true);
});

function hindiCatalog() {
  fixture.products = [loose('Jeera', 'जीरा'), loose('Sugar', 'चीनी'),
    { _id: 'pan', name: 'Non-Stick Pan', variants: [{ _id: 'pan1', name: 'Regular' }] }];
}

test('supplied Ram bill question selects the unique saved named bill without changing it', async () => {
  const note = voiceNotes.notes.find(entry => entry.id === 'ram-bill-question');
  fixture.bills = [
    { _id: 'active', version: 2, active: true, status: 'open', displayName: 'अजय', lines: [] },
    { _id: 'ram', version: 4, active: false, status: 'held', displayName: 'राम खिलावन', lines: [] },
  ];
  const result = await call(3001, note.transcripts.gemini3Flash);
  expect(result).toMatchObject({ status: 'proposal', action: { kind: 'read_bill',
    destination: { id: 'ram', version: 4 } } });
  expect(fixture.billFilter).toMatchObject({ tenantId: 'store1', actorId: 'operator1', counterId: 'counter1' });
  expect(fixture.state.recentAction).toBeUndefined();
  expect((await call(3002, note.transcripts.whisperLargeV3)).action.destination.id).toBe('ram');
});

test('bill read asks for a full name when the spoken prefix matches multiple bills', async () => {
  fixture.bills = [
    { _id: 'ram1', version: 2, active: true, status: 'open', displayName: 'राम खिलावन', lines: [] },
    { _id: 'ram2', version: 2, active: false, status: 'held', displayName: 'राम कुमार', lines: [] },
  ];
  const result = await call(3003, 'राम के बिल में कितने आइटम हैं?');
  expect(result.status).toBe('clarify');
  expect(result.action).toBeUndefined();
  expect((await call(3004, 'इस बिल में कितने आइटम हैं?')).action.destination.id).toBe('ram1');
  expect((await call(3005, 'राम कुमार के बिल में कितने आइटम हैं?')).action.destination.id).toBe('ram2');
  expect((await call(3006, 'राम के बिल में चीनी जोड़ दो')).action?.kind).not.toBe('read_bill');
  expect((await call(3007, 'इस बिल में कौन-कौन से आइटम हैं?'))).toMatchObject({
    status: 'proposal', action: { kind: 'read_bill', destination: { id: 'ram1', version: 2 } },
  });
  expect((await call(3008, 'राम के बिल में क्या-क्या सामान है?')).status).toBe('clarify');
});

test('a recent named bill read binds only a read-only "उस बिल" follow-up', async () => {
  fixture.bills = [
    { _id: 'ajay', version: 2, active: true, status: 'open', displayName: 'अजय', lines: [] },
    { _id: 'ram', version: 4, active: false, status: 'held', displayName: 'राम खिलावन', lines: [] },
  ];
  expect((await call(3020, 'राम खिलावन के बिल में कितने आइटम हैं?')).action.destination.id).toBe('ram');
  expect((await call(3021, 'उस बिल में कितने आइटम हैं?')).action?.destination.id).toBe('ram');
  expect((await call(3022, 'उस बिल से चीनी हटा दो')).action).toBeUndefined();
  fixture.bills[1].version++;
  expect((await call(3023, 'उस बिल में कितने आइटम हैं?')).action).toBeUndefined();
  expect((await call(3024, 'इस बिल में कितने आइटम हैं?')).action.destination.id).toBe('ajay');
  fixture.state.lastReadBill.expiresAt = new Date(Date.now() - 1000);
  expect((await call(3025, 'उस बिल में कितने आइटम हैं?')).action).toBeUndefined();
});

test('a bounded add then total request plans one add and a saved-total read', async () => {
  fixture.products = [loose('Sugar', 'चीनी')];
  const planned = await browserTurn(3010, '20 रुपये की चीनी जोड़ दो और कुल बताओ');
  expect(planned).toMatchObject({ status: 'proposal', action: { kind: 'add_items',
    items: [{ amountMinor: 2000 }], resolvedItems: [{ productId: 'Sugar' }], readSavedTotal: true } });
  expect((await browserTurn(3011, '20 रुपये की चीनी हटाओ और कुल बताओ')).action).toBeUndefined();
  expect((await browserTurn(3012, '20 रुपये की चीनी जोड़ दो और पेमेंट करो और कुल बताओ')).action).toBeUndefined();
  expect((await browserTurn(3013, '20 रुपये की अनजानी चीज़ जोड़ दो और कुल बताओ')).action).toBeUndefined();
  expect((await browserTurn(3010, '20 रुपये की चीनी जोड़ दो और कुल बताओ')).status).toBe('duplicate');
});

test('semantic fallback understands varied add and remove wording and a completed cash reply', async () => {
  fixture.products = [loose('Atta', 'आटा'), { _id: 'milk', name: 'Milk', aliases: ['दूध पैकेट'],
    variants: [{ _id: 'milk-pack', name: 'Packet', isActive: true }] }];
  fixture.bills[0].displayName = 'राम खिलावन';
  fixture.bills[0].lines = [{ lineId: 'line1', productId: 'milk', variantId: 'milk-pack', qty: 1,
    view: { name: 'Milk', variantName: 'Packet', lineMinor: 2000 } }];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/planner');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const modelInputs = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'fixture/planner',
      supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) };
    const input = JSON.parse(JSON.parse(options.body).messages[1].content).text;
    modelInputs.push(input);
    const decision = input.includes('रिसीव') ? { method: 'cash', methodSpan: 'कैश', receiptSpan: 'रिसीव हो गया' } :
      input.includes('दूध') ? { op: 'remove', product: 'दूध पैकेट', row: 1 } :
        { op: 'add', product: 'आटा', row: 0 };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(decision) } }] }) };
  }));
  expect(await browserTurn(9001, 'भैया राम खिलावन के बिल में दस रुपये का आटा रख दीजिए'))
    .toMatchObject({ status: 'proposal', action: { kind: 'add_items', targetName: 'राम खिलावन',
      items: [{ amountMinor: 1000 }], resolvedItems: [{ productId: 'Atta' }] } });
  fixture.state = null;
  expect(await browserTurn(9002, 'दूध पैकेट अब नहीं चाहिए, बिल से निकाल दीजिए'))
    .toMatchObject({ status: 'proposal', action: { kind: 'remove_item', lineId: 'line1' } });
  fixture.state = null;
  expect(await browserTurn(9003, 'please आटा दस रुपये का जोड़ दीजिए'))
    .toMatchObject({ status: 'proposal', action: { kind: 'add_items', targetName: 'context',
      items: [{ amountMinor: 1000 }], resolvedItems: [{ productId: 'Atta' }] } });
  fixture.state = null;
  expect((await browserTurn(9004, 'दूध पैकेट निकाल देना बिल से')).action).toMatchObject({ kind: 'remove_item' });
  expect(modelInputs).toHaveLength(3);
  fixture.state = null;
  expect((await browserTurn(9005, 'बिल बना दो')).question).toContain('₹20');
  expect(await browserTurn(9006, 'पेमेंट कैश में रिसीव हो गया')).toMatchObject({ status: 'proposal',
    action: { kind: 'payment_received', method: 'cash', amountMinor: 2000, fullVoicePayment: true,
      attested: true, downloadPdf: true } });
  expect(modelInputs.at(-1)).toBe('पेमेंट कैश में रिसीव हो गया');
  expect((await browserTurn(9007, 'पेमेंट कैश में रिसीव हो गया')).action).toBeUndefined();
});

test('semantic payment fallback cannot invent receipt, partial amount or override a stale quote', async () => {
  fixture.bills[0].lines = [{ lineId: 'line1', productId: 'milk', variantId: 'milk-pack', qty: 1,
    view: { name: 'Milk', lineMinor: 2000 } }];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/planner');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  vi.stubGlobal('fetch', vi.fn(async (url) => url.endsWith('/models') ? { ok: true,
    json: async () => ({ data: [{ id: 'fixture/planner', supported_parameters: ['structured_outputs', 'tools'],
      pricing: { prompt: '0', completion: '0' } }] }) } : { ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ method: 'cash',
      methodSpan: 'कैश', receiptSpan: 'रिसीव हो गया' }) } }] }) }));
  for (const [i, reply] of ['पेमेंट कैश में रिसीव नहीं हुआ', 'कैश या UPI में रिसीव हो गया',
    'कैश में दस रुपये ही मिले', 'पेमेंट कैश में रिसीव हो गया?', 'कैश मिलेंगे',
    'cash payment not received'].entries()) {
    fixture.state = null;
    expect((await browserTurn(9100 + i * 2, 'बिल बना दो')).status).toBe('clarify');
    expect((await browserTurn(9101 + i * 2, reply)).action).toBeUndefined();
  }
  fixture.state = null;
  expect((await browserTurn(9120, 'बिल बना दो')).status).toBe('clarify');
  fixture.bills[0].version++;
  expect((await browserTurn(9121, 'पेमेंट कैश में रिसीव हो गया')).action).toBeUndefined();
});

test('semantic payment reply records UPI only after the current quoted bill and explicit receipt', async () => {
  fixture.bills[0].lines = [{ lineId: 'line1', productId: 'milk', variantId: 'milk-pack', qty: 1,
    view: { name: 'Milk', lineMinor: 2000 } }];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/planner');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  vi.stubGlobal('fetch', vi.fn(async (url) => url.endsWith('/models') ? { ok: true,
    json: async () => ({ data: [{ id: 'fixture/planner', supported_parameters: ['structured_outputs', 'tools'],
      pricing: { prompt: '0', completion: '0' } }] }) } : { ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ method: 'upi',
      methodSpan: 'यूपीआई', receiptSpan: 'रिसीव हो गया' }) } }] }) }));
  expect((await browserTurn(9150, 'यूपीआई पेमेंट रिसीव हो गया')).action).toBeUndefined();
  expect((await browserTurn(9151, 'बिल बना दो')).question).toContain('₹20');
  expect(await browserTurn(9152, 'यूपीआई पेमेंट रिसीव हो गया')).toMatchObject({ status: 'proposal',
    action: { kind: 'payment_received', method: 'upi', amountMinor: 2000,
      attested: true, fullVoicePayment: true } });
});


function plannerFixture(...decisions) {
  hindiCatalog();
  fixture.bills[0].displayName = 'Private customer';
  fixture.bills[0].lines = [{ productId: 'Jeera', variantId: 'Jeera-loose', lineId: 'line1',
    amountMinor: 500, view: { name: 'Jeera' } }];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/planner');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'fixture/planner',
      supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) };
    requests.push(JSON.parse(JSON.parse(options.body).messages[1].content));
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(decisions.shift()) } }] }) };
  }));
  return requests;
}

test('complete catalog orders do not depend on the planner or drop product modifiers', async () => {
  const requests = plannerFixture();
  fixture.products.push(loose('Besan', 'बेसन'));
  expect(await call(2001, '20 का बेसन ऐड कर दो')).toMatchObject({ action: { targetName: 'context',
    items: [{ amountMinor: 2000 }], resolvedItems: [{ productId: 'Besan' }] } });
  expect(await call(2002, 'एक नॉन स्टिक पैन')).toMatchObject({ action: {
    items: [{ quantity: 1 }], resolvedItems: [{ productId: 'pan' }] } });
  expect((await call(2003, '20 का बेसन ऐड मत कर दो')).action).toBeUndefined();
  expect(requests).toHaveLength(0);
  expect((await call(2004, '20 का भुना बेसन ऐड कर दो')).action).toBeUndefined();
  expect(requests).toHaveLength(1);
});

test('loanword spelling in a store label is resolved locally, but competing matches stay ambiguous', async () => {
  const requests = plannerFixture();
  fixture.products[2].name = 'Nonstic Pan';
  expect(await call(2005, 'एक नॉन स्टिक पैन')).toMatchObject({ action: {
    items: [{ quantity: 1 }], resolvedItems: [{ productId: 'pan' }] } });
  fixture.products.push({ _id: 'other', name: 'Nonstick Pan', variants: [{ _id: 'other1', name: 'Regular' }] });
  expect((await call(2006, 'दो नॉन स्टिक पैन')).status).toBe('clarify');
  expect(requests).toHaveLength(0);
});

test('only reuse a committed addition with the same wording, fresh bill version and unique product', async () => {
  const requests = plannerFixture({ op: 'add', row: 0, product: 'chini' });
  fixture.products.push(loose('Haldi', 'हल्दी'));
  const first = await call(2010, 'bhaiya isme bees ki chini bhi daal dena');
  expect(first.additionFrame.signature).toMatch(/^[a-f0-9]{64}$/);
  const memory = { billId: 'bill1', version: 4, additionFrame: first.additionFrame };
  fixture.bills[0].version = 4;
  let seq = 2010;
  const next = (text, vocabulary = memory) => understandVoiceUtterance({ ...base, text, vocabulary,
    utteranceId: '12345678-1234-1234-1234-' + String(++seq).padStart(12, '0') });
  expect(await next('bhaiya isme das ki haldi bhi daal dena')).toMatchObject({ action: {
    items: [{ amountMinor: 1000 }], resolvedItems: [{ productId: 'Haldi' }] } });
  expect((await next('bhaiya isme das ki haldi bhi mat daal dena')).action).toBeUndefined();
  expect(requests).toHaveLength(1);
  expect((await next('isme das ki haldi bhi daal dena')).action).toBeUndefined();
  expect((await next('bhaiya isme tees ki haldi bhi daal dena', { ...memory, version: 3 })).action).toBeUndefined();
  expect((await next('bhaiya isme bees ki haldi bhi daal dena', { ...memory, billId: 'other' })).action).toBeUndefined();
  expect((await next('bhaiya isme 15 ki haldi bhi daal dena', { ...memory, additionFrame: {
    ...first.additionFrame, until: Date.now() - 1 } })).action).toBeUndefined();
  expect(requests).toHaveLength(5);
  fixture.products.push(loose('Other turmeric', 'haldi'));
  fixture.products.at(-2).aliases.push('haldi');
  expect((await next('bhaiya isme paanch ki haldi bhi daal dena')).action).toBeUndefined();
  expect(requests).toHaveLength(5);
});

test('the planner resolves free wording before the number-first parser and checks the spoken price and label', async () => {
  const remove = { op: 'remove', row: 1, product: '' };
  const requests = plannerFixture(remove, remove, remove, { op: 'add', row: 0, product: 'जरा' });
  expect(await call(1101, 'पांच का जरा हटा दो उसमें से')).toMatchObject({ status: 'proposal',
    action: { kind: 'remove_item', lineId: 'line1', modelSelected: true } });
  expect((await call(1102, 'दस का जरा हटा दो उसमें से')).status).toBe('clarify');
  expect((await call(1103, 'पांच का बेसन हटा दो उसमें से')).status).toBe('clarify');
  expect(await call(1104, 'दिनेश के नाम पर पांच का जरा')).toMatchObject({ action: {
    kind: 'add_items', targetName: 'दिनेश', items: [{ amountMinor: 500 }], resolvedItems: [{ productId: 'Jeera' }] } });
  expect(requests).toHaveLength(4);
  expect(requests[0].bill.history).toMatchObject([{ row: 1, value: 5, unit: 'INR' }]);
  expect(JSON.stringify(requests)).not.toMatch(/दिनेश|Private|line1|store1|bill1|operator1/);
});

test('AI classifies conversational checkout while the server binds only the current nonempty bill', async () => {
  const finish = { op: 'finish' };
  const requests = plannerFixture(finish, finish, finish, { op: 'unknown' }, { ...finish, method: 'cash' }, finish);
  for (const [i, text] of ['अभी वाले बिल की बिलिंग कर दो', 'abhi wale bill ki billing kardo',
    'भैया इसी की बिलिंग कर दीजिए'].entries()) {
    const result = await call(2100 + i, text);
    expect(result.action).toMatchObject({ kind: 'finalize', modelSelected: true,
      destination: { id: 'bill1', version: 3 } });
    expect(result.action.method).toBeUndefined();
    expect(result.context).toEqual({ billId: 'bill1', billVersion: 3 });
  }
  expect(requests[0]).toEqual({ text: 'अभी वाले बिल की बिलिंग कर दो',
    destination: { type: 'current', state: 'open', items: 1 } });
  expect((await call(2103, 'इसकी बिलिंग कर सकते हो')).action).toBeUndefined();
  expect((await call(2104, 'अभी बिलिंग कर दो')).action).toBeUndefined();
  expect((await call(2105, 'राम वाले बिल की बिलिंग कर दो')).action).toBeUndefined();
  expect((await call(2106, 'अभी वाले बिल की बिलिंग मत करना')).action).toBeUndefined();
  expect((await call(2107, 'पिछले बिल की बिलिंग कर दो')).action).toBeUndefined();
  expect(requests).toHaveLength(6);
  expect(await call(2108, 'बिल क्लियर कर दो')).toMatchObject({ action: { kind: 'finalize' } });
});

test('active and held bill completion use scoped versions and never guess payment or choose among multiple next bills', async () => {
  const finish = { op: 'finish', row: 0, product: '' };
  const requests = plannerFixture(finish, finish, finish, finish, finish);
  fixture.bills.push({ _id: 'held1', displayName: 'अजय', version: 8, status: 'held', lines: [{ view: { name: 'Private item' } }] });
  const result = await call(1201, 'अजय का बिल क्लियर कर दो');
  expect(result).toMatchObject({ action: { kind: 'finalize', destination: { id: 'held1', version: 8 } },
    context: { billId: 'bill1', billVersion: 3 } });
  expect(result.action.method).toBeUndefined();
  expect(await call(1202, 'इस बिल को क्लियर कर दो')).toMatchObject({ action: { destination: { id: 'bill1', version: 3 } } });
  expect(await call(1203, 'अगला बिल क्लियर करो')).toMatchObject({ action: { destination: { id: 'held1', version: 8 } } });
  expect((await call(1204, 'अमन का बिल क्लियर कर दो')).action).toBeUndefined();
  expect((await call(1205, 'बिल पर ध्यान दो')).action).toBeUndefined();
  fixture.bills.push({ _id: 'held2', displayName: 'अजय', version: 2, status: 'held', lines: [{}] });
  expect((await call(1206, 'अगला बिल क्लियर करो')).action).toBeUndefined();
  expect((await call(1207, 'अजय का बिल क्लियर कर दो')).action).toBeUndefined();
  expect(JSON.stringify(requests)).not.toMatch(/अजय|अमन|Private|held1|bill1/);
  expect(requests).toHaveLength(5);
});

test('a failed, negated or financially incomplete turn cannot delegate payment or invent a number', async () => {
  const requests = plannerFixture({ op: 'add', row: 0, product: 'चीनी', quantity: 20 },
    { op: 'add', row: 0, product: 'चीनी' }, { op: 'finish', row: 0, product: '' });
  expect((await call(1301, 'दिनेश को 5:00 का 0-2')).action).toBeUndefined();
  expect((await call(1302, 'इस बिल में कैश मिला')).question).toContain('रकम');
  expect((await call(1303, 'अमन का बिल क्लियर मत करना')).action).toBeUndefined();
  expect(requests).toHaveLength(0);
  for (const [i, text] of ['चीनी भी लिख लेना पचास का', 'जीरा भी लिख लेना पचास का', 'दस का जीरा हटा दो उसमें से'].entries())
    expect((await call(1310 + i, text)).action).toBeUndefined();
  expect(requests).toHaveLength(3);
});

test.each(['jira', 'jeera', 'जीरा', 'chini', 'sugar', 'sakkar', 'शक्कर', 'सक्कर', 'शुगर', 'चीनी'])(
  'binds a separate amount to the heard label %s without a model call', async label => {
    hindiCatalog();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const name = ['jira', 'jeera', 'जीरा'].includes(label) ? 'Jeera' : 'Sugar';
    expect(await call(801, label)).toMatchObject({ status: 'clarify', question: expect.stringContaining(name) });
    expect(fixture.productFilter).toEqual({ tenantId: 'store1', isActive: true });
    expect(await call(802, 'बीस रुपये')).toMatchObject({ status: 'proposal',
      action: { kind: 'add_items', targetName: 'context', items: [{ kind: 'amount', amountMinor: 2000 }],
        resolvedItems: [{ productId: name, variantId: name + '-loose' }] } });
    expect(fixture.state.pending).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

test('a spoken शक्कर amount resolves the current store चीनी without a model call', async () => {
  hindiCatalog();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  expect(await call(807, 'बीस रुपये की शक्कर')).toMatchObject({ status: 'proposal',
    action: { kind: 'add_items', items: [{ amountMinor: 2000, productText: 'शक्कर' }],
      resolvedItems: [{ productId: 'Sugar', variantId: 'Sugar-loose' }] } });
  expect(fixture.productFilter).toEqual({ tenantId: 'store1', isActive: true });
  expect(fetch).not.toHaveBeenCalled();
});

test.each(['nonstick pan', 'नॉनस्टिक पैन', 'नॉन स्टिक पैन', 'नॉन-स्टिक पैन'])(
  'recognizes compound names in a single order and over two turns %s', async name => {
    hindiCatalog();
    expect(await call(810, 'एक ' + name)).toMatchObject({ status: 'proposal', action: { resolvedItems: [{ variantId: 'pan1' }] } });
    expect(await call(811, name)).toMatchObject({ status: 'clarify', pending: { variantId: 'pan1' } });
    expect(await call(812, 'दो पीस')).toMatchObject({ status: 'proposal', action: { items: [{ quantity: 2 }], resolvedItems: [{ variantId: 'pan1' }] } });
  });

test('stale or changed products and vague replies cannot add or retarget the last label', async () => {
  hindiCatalog();
  await call(820, 'जीरा');
  expect((await call(821, 'हाँ')).action).toBeUndefined();
  await call(822, 'चीनी');
  fixture.bills[0].version++;
  expect((await call(823, 'आधा किलो')).action).toBeUndefined();
  await call(824, 'sugar');
  fixture.products[1].variants[0]._id = 'changed';
  expect((await call(825, '10 का')).action).toBeUndefined();
  await call(826, 'jira');
  fixture.state.pending.expiresAt = new Date(0).toISOString();
  expect((await call(827, '100 ग्राम')).action).toBeUndefined();
});

test('a spoken product in a Hinglish reference can add to this bill without modifying the previous row', async () => {
  const requests = plannerFixture({ op: 'add', product: 'Sugar', row: 0 }, { op: 'set', product: '', row: 1 });
  expect(await call(1901, 'bhaiya isme bees ki chini bhi daal dena')).toMatchObject({
    action: { kind: 'add_items', items: [{ amountMinor: 2000 }], resolvedItems: [{ productId: 'Sugar' }] } });
  expect(requests[0].catalogHint).toEqual({ spoken: 'chini', name: 'Sugar' });
  expect((await call(1902, 'इसमें दस की चीनी कर देना')).action).toBeUndefined();
});

test('reusing a local name requires the same bill version and a current unique catalog match', async () => {
  hindiCatalog();
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'false');
  const entry = { terms: ['Sugar', 'चीनी'], id: 'Sugar-loose', productId: 'Sugar', kind: 'amount', until: Date.now() + 20000 };
  const vocabulary = { billId: 'bill1', version: 3, labels: new Map([['शकर', entry]]) };
  const ask = n => understandVoiceUtterance({ ...base, utteranceId: '12345678-1234-1234-1234-123456789ab' + n,
    text: n + ' की शकर', vocabulary });
  expect((await ask(1)).action.resolvedItems[0].productId).toBe('Sugar');
  vocabulary.version = 2;
  expect((await ask(2)).action).toBeUndefined();
  vocabulary.version = 3;
  vocabulary.billId = 'other';
  expect((await ask(3)).action).toBeUndefined();
  vocabulary.billId = 'bill1';
  fixture.products[1].variants[0].isActive = false;
  expect((await ask(4)).action).toBeUndefined();
});

test('full-order speech evidence repairs a split word without changing recipient or sibling lines', async () => {
  const requests = plannerFixture();
  const result = await call(1801, 'दिनेश को दस का जी राह बीस की चीनी', ['दिनेश को दस का जीरा बीस की चीनी']);
  expect(result).toMatchObject({ status: 'proposal', corrected: ['Jeera'], action: { targetName: 'दिनेश',
    items: [{ amountMinor: 1000 }, { amountMinor: 2000 }], resolvedItems: [{ productId: 'Jeera' }, { productId: 'Sugar' }] } });
  expect(await call(1802, '1 non tick pen', ['1 non stick pan'])).toMatchObject({ corrected: ['Non-Stick Pan'],
    action: { items: [{ kind: 'count', quantity: 1 }], resolvedItems: [{ variantId: 'pan1' }] } });
  expect(requests).toEqual([]);
});

test.each([
  ['20 का जी रह', ['50 का जीरा']],
  ['20 का जी रह', ['20 का जीरा', '20 का चीनी']],
  ['20 का जी रह', ['20 का जीरा हटाओ']],
  ['दिनेश को 20 का जी रह', ['अमन को 20 का जीरा']],
  ['20 का जी रह', ['20 किलो जीरा']],
  ['20 का जी रह', ['20 का जीरा मत डालो']],
  ['20 का जी रह', ['20 का जीरा 10 की चीनी']],
  ['दिनेश को 5:00 का 0-2', ['दिनेश को 5 का जीरा']],
])('an alternative cannot change protected facts in %s with %j', async (text, alternatives) => {
  const requests = plannerFixture({ matches: [{ heard: 'जी रह', english: 'Jeera', hindi: 'जीरा', alternative: '' }] });
  expect((await call(1803, text, alternatives)).action).toBeUndefined();
  expect(requests).toEqual([]);
});

test('one contextual model request can confirm only the recent sound match on the same bill', async () => {
  const reply = { matches: [{ heard: 'जी रह', english: 'Jeera', hindi: 'जीरा', alternative: '' }] };
  const requests = plannerFixture(reply);
  expect(await call(1804, '20 का जी रह')).toMatchObject({ corrected: ['Jeera'],
    action: { items: [{ amountMinor: 2000 }], resolvedItems: [{ variantId: 'Jeera-loose' }] } });
  expect(requests).toEqual([{ names: ['जी रह'], hints: [{ heard: 'जी रह', recent: 'Jeera', similar: 'Jeera' }] }]);
});

test('context does not let a model substitute a different stocked item or leak the active bill to another recipient', async () => {
  const wrong = { matches: [{ heard: 'जी रह', english: 'Sugar', hindi: 'चीनी', alternative: '' }] };
  const requests = plannerFixture(wrong, null);
  expect((await call(1805, '20 का जी रह')).action).toBeUndefined();
  fixture.state = null;
  expect((await call(1806, 'दिनेश को 10 का जी रह')).action).toBeUndefined();
  expect(requests[1]).toEqual({ names: ['जी रह'] });
});

test('an exact primary, a variant tie and an unrelated alternate cannot be overwritten', async () => {
  hindiCatalog();
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'false');
  expect((await call(1807, '20 का जीरा', ['20 का चीनी'])).action.resolvedItems[0].productId).toBe('Jeera');
  expect((await call(1808, '10 का जी राह', ['10 का चीनी'])).action).toBeUndefined();
  fixture.state = null;
  fixture.products.push(loose('Cumin', 'जीरा'));
  expect((await call(1809, '15 का जी रह', ['15 का जीरा'])).action).toBeUndefined();
});

test('recognition alternatives only suggest unique labels, never actions, conflicting names or amounts', async () => {
  hindiCatalog();
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'false');
  expect((await call(830, 'unheard', ['जीरा', 'चीनी'])).pending).toBeFalsy();
  expect((await call(831, 'undetected', ['10 का जीरा', 'cash'])).pending).toBeFalsy();
  expect((await call(832, 'unknown', ['जीरा'])).pending.variantId).toBe('Jeera-loose');
  expect((await call(833, 'चीनी', ['जीरा'])).pending.variantId).toBe('Sugar-loose');
  expect(await call(834, 'आधा किलो')).toMatchObject({ action: { items: [{ quantity: .5, unit: 'kg' }],
    resolvedItems: [{ variantId: 'Sugar-loose' }] } });
  expect((await call(835, 'Amul Milk मत जोड़ो', ['जीरा'])).action).toBeUndefined();
  expect(fixture.state.pending).toBeFalsy();
});

function draftFixture() {
  fixture.products = [loose('Sugar', 'चीनी'), loose('Besan', 'बेसन'),
    { _id: 'soap', name: 'Soap', variants: [{ _id: 'bar', name: 'Bar' }] }];
  fixture.bills[0].displayName = 'Private customer';
  fixture.bills[0].lines = [
    { lineId: 'line1', productId: 'Sugar', variantId: 'Sugar-loose', amountMinor: 1000, view: { name: 'Sugar' } },
    { lineId: 'line2', productId: 'soap', variantId: 'bar', qty: 1, view: { name: 'Soap' } },
  ];
}

test('binds distinct mixed changes on one bill with one product query and no provider', async () => {
  draftFixture();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const result = await call(700, 'बिल से चीनी को हटा दो और 2 किलो बेसन जोड़ दो फिर soap 3 कर दो');
  expect(result).toMatchObject({ status: 'proposal', context: { billId: 'bill1', billVersion: 3 },
    action: { kind: 'edit_draft', changes: [
      { op: 'remove', lineId: 'line1', productId: 'Sugar' },
      { op: 'add', quantity: 2, unit: 'kg', variantId: 'Besan-loose' },
      { op: 'set', lineId: 'line2', quantity: 3 },
    ] } });
  expect(fixture.productFilter).toEqual({ tenantId: 'store1', isActive: true });
  expect(fetch).not.toHaveBeenCalled();
});

test('one structured call interprets reordered edits and rejects changed products, invented amounts and partial results', async () => {
  draftFixture();
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/drafts');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const remove = { op: 'remove', product: 'Sugar' };
  const update = { op: 'set', product: 'Soap' };
  const answers = [[remove, update], [remove], [remove, { ...update, quantity: 22 }],
    [remove, { ...update, product: 'Salt' }], [remove, { ...update, op: 'remove' }], [remove, { ...update, op: 'pay' }]];
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'fixture/drafts',
      supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) };
    requests.push(JSON.parse(JSON.parse(options.body).messages[1].content));
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ steps: answers.shift() }) } }] }) };
  }));
  const result = await call(720, 'remove sugar and set soap to 4');
  expect(result.action.changes).toMatchObject([{ op: 'remove', lineId: 'line1' },
    { op: 'set', lineId: 'line2', quantity: 4, unit: 'pieces' }]);
  expect(requests).toHaveLength(1);
  expect(JSON.stringify(requests)).not.toMatch(/Private customer|bill1|line1|operator1|store1/);
  for (let i = 1; i <= 5; i++)
    expect((await call(720 + i, 'remove sugar and set soap to ' + (i + 4))).status).toBe('clarify');
  expect(requests).toHaveLength(6);
});

test.each(['चीनी हटाओ और 2 किलो चीनी', 'चीनी हटाओ और 2 किलो अज्ञातसामान',
  'चीनी हटाओ और 500 cash mile', 'राम को 2 साबुन और चीनी हटाओ', 'चीनी मत हटाओ और 2 साबुन',
  'दस का जीरा हटा दो और बीस का बेसन जोड़ दो', 'remove rice and add sugar',
  'चीनी हटाओ और 2 साबुन और 1 साबुन और 4 साबुन और 10 साबुन'])('cannot partially execute %s', async text => {
  draftFixture();
  const result = await call(730, text);
  expect(result.status).not.toBe('proposal');
  expect(result.action).toBeUndefined();
});

test('a named order binds the matching counter draft, including a different script, without guessing on a tie', async () => {
  fixture.products = [loose('Besan', 'बेसन')];
  fixture.bills.push({ _id: 'ram1', displayName: 'राम', active: false, status: 'held', version: 8 });
  const result = await call(600, 'Ram ko 4 kg besan');
  expect(result).toMatchObject({ status: 'proposal', action: { kind: 'add_items', targetName: 'ram',
    namedBill: { id: 'ram1', version: 8 } }, context: { billId: 'bill1', billVersion: 3 } });
  fixture.bills.push({ _id: 'ram2', displayName: 'Ram', active: false, status: 'held', version: 1 });
  expect((await call(601, 'राम को 4 किलो बेसन')).status).toBe('clarify');
  expect((await call(602, 'सीमा देवी को 4 किलो बेसन')).action.namedBill).toBeNull();
});

test('AI parses reordered customer requests without getting the customer or choosing a target or quantity', async () => {
  fixture.products = [loose('Besan', 'बेसन')];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/named');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const valid = { kind: 'add', product: 'बेसन', measure: 'चार किलो' };
  const answers = [valid, { ...valid, targetName: 'context' }, { ...valid, measure: 'दो किलो' },
    { ...valid, measure: 'चार' }, { ...valid, product: 'चावल' }, { ...valid, kind: 'checkout_request' }];
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'fixture/named',
      supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) };
    requests.push(JSON.parse(JSON.parse(options.body).messages[1].content));
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(answers.shift()) } }] }) };
  }));
  const result = await call(610, 'सीमा देवी के लिए बेसन चार किलो लिख देना');
  expect(requests).toEqual([{ text: 'बेसन चार किलो लिख देना' }]);
  expect(result).toMatchObject({ status: 'proposal', action: { kind: 'add_items', targetName: 'सीमा देवी',
    namedBill: null, modelSelected: true, items: [{ kind: 'measured', quantity: 4, unit: 'kg' }] } });
  for (const [i, name] of ['राम', 'श्याम', 'मीना', 'रेखा', 'रवि'].entries())
    expect((await call(611 + i, name + ' को बेसन चार किलो लिख देना')).status).toBe('clarify');
  expect(requests).toHaveLength(6);
});

test('a continuous list uses active catalog names and aliases, with no model calls', async () => {
  fixture.products = [loose('Jeera', 'जीरा'), loose('Haldi', 'हल्दी'), loose('Sugar', 'चीनी'), loose('Besan', 'बेसन')];
  fixture.products[2].variants.push({ _id: 'packaged', name: 'Pack' });
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const [i, phrase] of ['20 का जीरा 10 की हल्दी 20 की चीनी 20 का बेसन',
    'बीस का जीरा दस की हल्दी बीस की चीनी बीस का बेसन', '20 ka ziraa 10 ki haldee 20 ki cheeni 20 ka besan'].entries()) {
    const result = await call(500 + i, phrase);
    expect(result.status).toBe('proposal');
    expect(result.action.items.map(item => item.amountMinor)).toEqual([2000, 1000, 2000, 2000]);
    expect(result.action.resolvedItems.map(item => item.variantId))
      .toEqual(['Jeera-loose', 'Haldi-loose', 'Sugar-loose', 'Besan-loose']);
  }
  expect(fetch).not.toHaveBeenCalled();
});

test('pronunciation matching handles aliases, prioritizes exact names and keeps ties unresolved', async () => {
  fixture.products = [loose('Tea', 'चाय पत्ती'), loose('Fennel', 'सौंफ'), loose('Fennel Seed', 'सौंफ')];
  const tea = await call(550, '20 की chaayy pattii');
  expect(tea.action.resolvedItems[0].productId).toBe('Tea');
  expect((await call(551, '20 की सौंफ')).status).toBe('clarify');
  fixture.products[1].isActive = false;
  expect((await call(552, '10 की सौंफ')).action.resolvedItems[0].productId).toBe('Fennel Seed');
});

test('one model call translates only unknown names and cannot substitute a price, ID or absent product', async () => {
  fixture.products = [loose('Sugar'), loose('Onion'), loose('Salt', 'नमक')];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/translations');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const sugar = { heard: 'shakkar', english: 'Sugar', hindi: 'चीनी', alternative: '' };
  const answers = [[sugar, { heard: 'pyaaz', english: 'Onion', hindi: 'प्याज', alternative: '' }],
    [{ ...sugar, amountMinor: 1 }], [{ ...sugar, id: 'Onion' }], [{ ...sugar, heard: 'other' }],
    [{ ...sugar, english: 'Unknown' }], [sugar]];
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'fixture/translations',
      supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) };
    requests.push(JSON.parse(JSON.parse(options.body).messages[1].content));
    const matches = answers.shift();
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ matches }) } }] }) };
  }));
  const result = await call(570, '30 ki shakkar 10 ka नमक 20 ka pyaaz');
  expect(requests).toEqual([{ names: ['shakkar', 'pyaaz'] }]);
  expect(result.action.resolvedItems.map(item => item.productId)).toEqual(['Sugar', 'Salt', 'Onion']);
  expect(result.action.items.map(item => item.amountMinor)).toEqual([3000, 1000, 2000]);
  for (let i = 1; i <= 4; i++) expect((await call(570 + i, i + ' ki shakkar')).status).toBe('clarify');
  fixture.products[0].variants[0].isActive = false;
  expect((await call(575, '5 ki shakkar')).status).toBe('clarify');
});

test('a committed focus supports conversational edits, with no customer data or invented values in the request', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/followup');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const decisions = [{ kind: 'set_quantity', row: 1 }, { kind: 'set_quantity', row: 1, quantity: 50 },
    { kind: 'checkout_request', row: 1 }, { kind: 'remove_item', row: 2 }];
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{
      id: 'fixture/followup', supported_parameters: ['structured_outputs', 'tools'],
      pricing: { prompt: '0', completion: '0' } }] }) };
    const body = JSON.parse(options.body);
    requests.push(JSON.parse(body.messages[1].content));
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(decisions.shift()) } }] }) };
  }));
  const bill = fixture.bills[0];
  bill.displayName = 'Private customer';
  fixture.bills.push({ _id: 'held', status: 'held', active: false, lines: [{ view: { name: 'Private product' } }] });
  fixture.products = [{ _id: 'sugar', name: 'Sugar', variants: [{ _id: 'loose', name: 'Loose', isActive: true }] }];
  await call(201, '20 ka sugar');
  bill.version++;
  bill.lines = [{ lineId: 'sugar-line', productId: 'sugar', variantId: 'loose', amountMinor: 2000,
    view: { name: 'Sugar', variantName: 'Loose' } }];
  bill.actions = [{ key: fixture.state.recentAction.utteranceId, version: bill.version }];
  expect(await call(202, 'उसे तीस का कर दो')).toMatchObject({ status: 'proposal', action: {
    kind: 'set_item_quantity', lineId: 'sugar-line', quantity: 30, unit: 'rs' },
  context: { billId: 'bill1', billVersion: 4 } });
  expect(requests[0].bill).toMatchObject({ count: 1, focus: 1, history: [{ row: 1, value: 20, unit: 'INR' }] });
  expect(JSON.stringify(requests)).not.toMatch(/Private|sugar-line|store1|operator1|bill1/);
  // The proposed change failed to commit. Never assume it happened.
  expect((await call(203, 'उसे बीस का रखो')).status).toBe('clarify');
  expect(requests).toHaveLength(1);
  for (const [index, phrase] of ['पहले को 40 रुपये कर दो', 'पहले को हटा दो', 'पहले वाला हटाओ'].entries())
    expect((await call(204 + index, phrase)).status).toBe('clarify');
  expect(requests).toHaveLength(4);
  expect((await call(207, 'उसे मत हटाना')).status).toBe('no_action');
  expect(requests).toHaveLength(4);
});

test('a negative reply clears pending work and a model cannot turn a refusal into checkout', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true'); vi.stubEnv('RETAIL_INTENT_PROVIDER', 'groq');
  vi.stubEnv('GROQ_API_KEY', 'test'); vi.stubEnv('RETAIL_INTENT_GROQ_FREE_VERIFIED', 'true');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'openai/gpt-oss-20b');
  const fetch = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{ id: 'openai/gpt-oss-20b' }] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      kind: 'checkout_request', productSpan: '', numberSpan: '' }) } }] }) });
  vi.stubGlobal('fetch', fetch);
  fixture.bills[0].lines = [{ lineId: 'milk', variantId: 'v500' }];
  expect((await call(901, '2 amul doodh')).status).toBe('clarify');
  expect((await call(902, 'उधार मत रखना')).status).toBe('no_action');
  expect(fixture.state.pending).toBeNull();
  expect((await call(903, 'हाँ')).status).toBe('no_action');
  expect(fetch).not.toHaveBeenCalled();
  expect((await call(904, 'Milk nahi chahiye')).status).toBe('no_action');
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('persists bounded question, rejects bare hmm as a choice, and binds reply to version', async () => {
  expect(await call(1, '2 amul doodh')).toMatchObject({ status: 'clarify' });
  expect(fixture.state.pending.candidates).toHaveLength(2);
  expect(fixture.billFilter).toMatchObject({ tenantId: 'store1', actorId: 'operator1', counterId: 'counter1' });
  expect(fixture.productFilter).toMatchObject({ tenantId: 'store1', isActive: true });
  expect(await call(2, 'hmm')).toMatchObject({ status: 'clarify' });
  expect(await call(3, 'doosra wala')).toMatchObject({ status: 'proposal', action: {
    resolvedItems: [{ productId: 'p1', variantId: 'v1000' }] } });
  expect(fixture.state.pending).toBeNull();
  expect(await call(3, 'doosra wala')).toMatchObject({ status: 'duplicate' });
  await call(4, '2 amul doodh');
  fixture.bills[0].version = 4;
  expect((await call(5, 'doosra wala')).status).not.toBe('proposal');
  expect(fixture.state.pending).toBeNull();
});
test('an uncertain customer requires a named answer and a later hmm cannot replay it', async () => {
  fixture.products = [{ _id: 'p1', name: 'Sugar', variants: [{ _id: 'v1', name: 'Loose', isActive: true }] }];
  fixture.customers = [{ _id: 'c1', name: 'Ajay', isActive: true }];
  const result = await call(11, 'Jay ko 2 sugar');
  expect(result.status).toBe('clarify');
  expect(await call(12, 'Ajay')).toMatchObject({ status: 'proposal', action: { customerId: 'c1' } });
  expect(await call(13, 'hmm')).toMatchObject({ status: 'no_action' });
});
test('Hindi and Hinglish amount phrases resolve both products for the active bill', async () => {
  fixture.products = [
    { _id: 'jeera', name: 'Jeera', aliases: ['जीरा'], variants: [{ _id: 'loose-jeera', name: 'Loose', isActive: true }] },
    { _id: 'haldi', name: 'Haldi', aliases: ['हल्दी'], variants: [{ _id: 'loose-haldi', name: 'Loose', isActive: true }] },
  ];
  for (const [index, speech] of ['10 ka jeera, haldi 10 wala', 'दस का जीरा, हल्दी दस वाला'].entries()) {
    const result = await call(index + 20, speech);
    expect(result).toMatchObject({ status: 'proposal', action: { targetName: 'context', resolvedItems: [
      { productId: 'jeera', variantId: 'loose-jeera' },
      { productId: 'haldi', variantId: 'loose-haldi' },
    ] }, context: { billId: 'bill1', billVersion: 3 } });
  }
  expect(fixture.productFilter).toMatchObject({ tenantId: 'store1', isActive: true });
});
test('bill clear finalizes without inventing a payment and stays bound to this bill version', async () => {
  fixture.bills[0].lines = [{ lineId: 'line1', variantId: 'v500' }];
  expect(await call(31, 'bill clear kardo')).toMatchObject({ status: 'proposal',
    action: { kind: 'finalize' }, context: { billId: 'bill1', billVersion: 3 } });
  expect(fixture.state.pending).toBeNull();
  fixture.bills = [];
  expect(await call(32, '100 cash mile')).toMatchObject({ status: 'proposal',
    action: { kind: 'payment_received', settlementBillId: 'bill1', amountMinor: 10000 } });
  expect((await call(33, 'haan')).status).not.toBe('proposal');
});
test('PDF completion acts on the current bill without claiming payment', async () => {
  fixture.bills[0].lines = [{ lineId: 'line1', variantId: 'v500' }];
  expect(await call(50, 'बिल पूरा करके पीडीएफ निकालो')).toMatchObject({ status: 'proposal',
    action: { kind: 'finalize', downloadPdf: true }, context: { billId: 'bill1', billVersion: 3 } });
});
test('misheard Hindi and English product names resolve within the store catalog', async () => {
  fixture.products = [
    { _id: 'jeera', name: 'Jeera', aliases: ['जीरा'], variants: [{ _id: 'j', name: 'Loose', isActive: true }] },
    { _id: 'rusk', name: 'Rusk', variants: [{ _id: 'r', name: '1 piece', isActive: true }] },
    { _id: 'besan', name: 'Besan', aliases: ['बेसन'], variants: [{ _id: 'b', name: 'Loose', isActive: true }] },
    { _id: 'chilli', name: 'Chilli', aliases: ['मिर्च'], variants: [{ _id: 'c', name: 'Loose', isActive: true }] },
  ];
  expect(await call(41, '10 का जीरह')).toMatchObject({ status: 'proposal', action: {
    resolvedItems: [{ productId: 'jeera', variantId: 'j' }] } });
  expect(await call(42, 'एक पीस रिस्क')).toMatchObject({ status: 'proposal', action: {
    resolvedItems: [{ productId: 'rusk', variantId: 'r' }] } });
  expect(await call(43, 'एक पीस की तरह दे')).toMatchObject({ status: 'clarify' });
});
test('spoken ten-rupee chilli and one milk resolve on the active bill', async () => {
  fixture.products = [loose('Chilli', 'मिर्च'), { _id: 'milk', name: 'Milk', aliases: ['दूध'],
    variants: [{ _id: 'milk-piece', name: '1 piece', isActive: true }] }];
  const result = await call(44, 'अब दस की मिर्च है, एक दूध');
  expect(result).toMatchObject({ status: 'proposal', action: { kind: 'add_items',
    targetName: 'context', items: [{ kind: 'amount', amountMinor: 1000, productText: 'मिर्च' },
      { kind: 'count', quantity: 1, productText: 'दूध' }],
    resolvedItems: [{ productId: 'Chilli' }, { productId: 'milk' }] },
  context: { billId: 'bill1', billVersion: 3 } });
  expect(fixture.productFilter).toMatchObject({ tenantId: 'store1', isActive: true });
});
test('a known rupee transcription collision asks before any money item is added', async () => {
  fixture.products = [{ _id: 'sugar', name: 'Sugar', aliases: ['चीनी'], variants: [
    { _id: 'loose', name: 'Loose', isActive: true }] }];
  const asked = await call(80, 'बिस्रुके कि चीनी');
  expect(asked).toMatchObject({ status: 'clarify', question: 'क्या ₹20 की चीनी जोड़ूँ?' });
  expect(fixture.state.pending).toMatchObject({ kind: 'confirm', billId: 'bill1', billVersion: 3 });
  expect(await call(81, 'हाँ')).toMatchObject({ status: 'proposal', action: { kind: 'add_items',
    items: [{ kind: 'amount', amountMinor: 2000, productText: 'चीनी' }],
    resolvedItems: [{ productId: 'sugar', variantId: 'loose' }] } });
  expect(fixture.state.pending).toBeNull();
  expect((await call(82, 'बिस्रुके कि अनजाना')).status).toBe('clarify');
});
test('a unique fuzzy Sugar removal selects the active bill line without a question', async () => {
  fixture.products = [{ _id: 'sugar', name: 'Sugar', aliases: ['चीनी'], variants: [
    { _id: 'loose', name: 'Loose', isActive: true }] }];
  fixture.bills[0].lines = [{ lineId: 'sugar-line', variantId: 'loose' }];
  expect(await call(90, 'शोगर बिल से रिमूव कर दो')).toMatchObject({ status: 'proposal', action: {
    kind: 'remove_item', lineId: 'sugar-line', resolvedItems: [{ productId: 'sugar', variantId: 'loose' }] } });
  expect((await call(91, 'हाँ')).status).toBe('no_action');
});
test('a model-selected natural removal can act when the spoken span matches one active line', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true'); vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/conversation-natural'); vi.stubEnv('OPENROUTER_API_KEY', 'fixture-key');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{
    id: 'fixture/conversation-natural', supported_parameters: ['structured_outputs', 'tools'],
    pricing: { prompt: '0', completion: '0' } }] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      kind: 'remove_item', productSpan: 'Sugar', numberSpan: '' }) } }] }) }));
  fixture.products = [{ _id: 'sugar', name: 'Sugar', variants: [{ _id: 'loose', name: 'Loose', isActive: true }] }];
  fixture.bills[0].lines = [{ lineId: 'sugar-line', variantId: 'loose' }];
  expect(await call(100, 'Sugar is bill mein nahi chahiye')).toMatchObject({ status: 'proposal', action: {
    kind: 'remove_item', lineId: 'sugar-line' } });
  expect((await call(101, 'हाँ')).status).toBe('no_action');
});
test('a model-selected natural quantity edit acts on one line and keeps ambiguous variants blocked', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true'); vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/conversation-edit'); vi.stubEnv('OPENROUTER_API_KEY', 'fixture-key');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ data: [{
    id: 'fixture/conversation-edit', supported_parameters: ['structured_outputs', 'tools'],
    pricing: { prompt: '0', completion: '0' } }] }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
      kind: 'set_quantity', productSpan: 'Sugar', numberSpan: '3' }) } }] }) }));
  fixture.products = [{ _id: 'sugar', name: 'Sugar', variants: [{ _id: 'loose', name: 'Loose', isActive: true }] }];
  fixture.bills[0].lines = [{ lineId: 'sugar-line', variantId: 'loose' }];
  expect(await call(110, 'Sugar ko 3 kilo karna hai')).toMatchObject({ status: 'proposal', action: {
    kind: 'set_item_quantity', lineId: 'sugar-line', quantity: 3, unit: 'kilo' } });
  fixture.products[0].variants.push({ _id: 'pack', name: '1 kg pack', isActive: true });
  expect(await call(111, 'Sugar hatao')).toMatchObject({ status: 'proposal', action: {
    kind: 'remove_item', lineId: 'sugar-line' } });
  fixture.bills[0].lines.push({ lineId: 'pack-line', variantId: 'pack' });
  fixture.state.lastTextAt = new Date(Date.now() - 4000);
  expect((await call(112, 'Sugar hatao')).status).toBe('clarify');
});

test('fast browser resolves exact Hindi and Hinglish whole-line removals without network', async () => {
  const requests = plannerFixture();
  const fast = (text, n) => understandVoiceUtterance({ ...base, fastBrowser: true, text,
    utteranceId: '12345678-1234-1234-1234-' + String(n).padStart(12, '0') });
  for (const [i, text] of ['बिल से जीरा निकाल दो', 'रिमूव जीरा फ्रॉम थे बिल', 'remove jeera from the bill',
    'पांच का जीरा हटा दो', 'अरे वो जीरा नहीं चाहिए', 'Remove the जरा थे बिल',
    'रिमूव थे जीरा फ्रॉम थे बिल', 'जीरा को इस बिल से हटा दीजिए प्लीज',
    'दिल में से जीरा निकाल दो', 'जीरा निकाल दो दिल में से'].entries())
    expect(await fast(text, i)).toMatchObject({ status: 'proposal', action: { kind: 'remove_item', lineId: 'line1' },
      context: { billId: 'bill1', billVersion: 3 } });
  expect((await fast('दस का जीरा हटा दो', 10)).status).toBe('clarify');
  fixture.bills[0].lines.push({ ...fixture.bills[0].lines[0], lineId: 'line2' });
  expect((await fast('जीरा हटा दो', 11)).status).toBe('clarify');
  expect(requests).toEqual([]);
  expect((await fast('जीरा मत हटाना', 12)).action).toBeUndefined();
});

test('जरा as a request, an ambiguous product or a conflicting catalog entry cannot remove cumin', async () => {
  const requests = plannerFixture();
  const say = (n, text) => understandVoiceUtterance({ ...base, fastBrowser: true, text,
    utteranceId: '52345678-1234-1234-1234-' + String(n).padStart(12, '0') });
  fixture.bills[0].lines.push({ productId: 'Sugar', variantId: 'Sugar-loose', lineId: 'sugar', view: { name: 'Sugar' } });
  expect((await say(1, 'जरा चीनी निकाल दो दिल में से')).action.lineId).toBe('sugar');
  expect((await say(2, 'जरा हटाओ')).action).toBeUndefined();
  fixture.products.push(loose('Zara', 'जरा'));
  expect((await say(3, 'Remove the जरा from the bill')).action).toBeUndefined();
  expect((await say(4, 'केशव के नाम पर पांच का जरा')).action).toBeUndefined();
  expect(requests).toEqual([]);
});

const browserTurn = (n, text) => understandVoiceUtterance({ ...base, fastBrowser: true, text,
  utteranceId: '62345678-1234-1234-1234-' + String(n).padStart(12, '0') });
test('spoken named basket with पे preserves both amounts', async () => {
  const requests = plannerFixture();
  fixture.products.push(loose('Besan', 'बेसन'));
  expect((await browserTurn(1, 'राम के नाम पे दस की चीनी, दस का बेसन')).action).toMatchObject({
    targetName: 'राम', items: [{ amountMinor: 1000 }, { amountMinor: 1000 }],
    resolvedItems: [{ productId: 'Sugar' }, { productId: 'Besan' }] });
  expect(requests).toHaveLength(0);
});
test.each(['एक नोन स्टिक पैन एड कर दो', 'एक नॉनस्टिक पैन एड करूँ', 'एक नॉनस्टिक पैन एड करो'])(
  'spoken pan order %s', async text => {
    const requests = plannerFixture();
    fixture.products[2].name = 'Nonstic Pan';
    expect((await browserTurn(1, text)).action).toMatchObject({ kind: 'add_items',
      items: [{ quantity: 1 }], resolvedItems: [{ productId: 'pan' }] });
    expect(requests).toHaveLength(0);
  });
test('fresh pan order replaces a pending quantity without adding the stale basket', async () => {
  hindiCatalog();
  expect((await browserTurn(1, 'चीनी, दस का जीरा')).pending?.kind).toBe('quantity');
  const reply = await browserTurn(2, 'एक नॉन स्टिक पैन एड कर दो');
  expect(reply.action).toMatchObject({ targetName: 'context', resolvedItems: [{ productId: 'pan' }] });
  expect(fixture.state.pending).toBeFalsy();
});
test.each(['एक नॉनस्टिक पैन एड करूँ?', 'एक नॉनस्टिक पैन एड मत करो'])('no sale for %s', async text => {
  hindiCatalog();
  expect((await browserTurn(1, text)).action).toBeUndefined();
});
const unfinished = 'रामखेलावन के नाम पर पांच का जरा पांच की हल्दी 5 की चीनी पांच';
test('spoken checkout quotes discounted total and accepts cash only for a fresh prompt without LLM', async () => {
  const requests = plannerFixture();
  fixture.bills[0].lines[0].view.lineMinor = 85500;
  fixture.bills[0].discountMinor = 1000;
  expect((await browserTurn(1, 'कैश मिला')).action).toBeUndefined();
  expect((await browserTurn(2, 'बिल कैश मिलकर आया है, बिल क्लियर कर दो')).question).toContain('₹845');
  expect((await browserTurn(3, 'कैश मिला।')).action).toMatchObject({
    kind: 'payment_received', amountMinor: 84500, method: 'cash', downloadPdf: true });
  expect((await browserTurn(4, 'cash mila')).action).toBeUndefined();
  expect(requests).toEqual([]);
});
test.each(['कैश में पैसे मिले', 'केश में पैसे मिल गए हैं।', 'पैसे कैश में मिले', 'cash me paise mile',
  'कैश में पैसा मिला है', 'नकद पैसे मिले', 'कैश में'])('phone cash reply %s needs a current quote and is single use', async reply => {
  const requests = plannerFixture();
  fixture.bills[0].lines[0].view.lineMinor = 5500;
  expect((await browserTurn(1, reply)).action).toBeUndefined();
  expect((await browserTurn(2, 'दिल बना दो।')).question).toContain('₹55');
  expect((await browserTurn(3, reply)).action).toMatchObject({
    kind: 'payment_received', amountMinor: 5500, method: 'cash', downloadPdf: true, fullVoicePayment: true });
  expect((await browserTurn(4, reply)).action).toBeUndefined();
  expect(requests).toEqual([]);
});
test.each(['कैश में पैसे नहीं मिले', 'कैश में आधे पैसे मिले', 'कैश में पैसे मिले?', 'कैश में पैसे मिलेंगे',
  'कैश में पैसे मिले या ऑनलाइन', 'कैश में 10 रुपये मिले'])('reject ambiguous cash reply %s', async reply => {
  plannerFixture();
  fixture.bills[0].lines[0].view.lineMinor = 5500;
  await browserTurn(1, 'बिल बना दो');
  expect((await browserTurn(2, reply)).action).toBeUndefined();
});
test('manual checkout rejects stale, negative or partial confirmations', async () => {
  const requests = plannerFixture();
  fixture.bills[0].lines[0].view.lineMinor = 500;
  const check = 'UPI चेक किया, पैसा मिला';
  expect((await browserTurn(1, check)).action).toBeUndefined();
  expect((await browserTurn(2, 'बिल बना दो')).question).toContain('₹5');
  expect((await browserTurn(3, 'ऑनलाइन नहीं मिला')).action).toBeUndefined();
  expect((await browserTurn(4, 'यूपीआई चेक किया, पैसा नहीं मिला')).action).toBeUndefined();
  await browserTurn(5, 'बिल क्लियर कर दो');

  fixture.bills[0].version++;
  expect((await browserTurn(7, check)).action).toBeUndefined();
  await browserTurn(8, 'बिल बना दो');
  fixture.state.pending.expiresAt = new Date(0).toISOString();
  expect((await browserTurn(9, 'कैश मिला')).action).toBeUndefined();
  await browserTurn(10, 'बिल बना दो');

  expect((await browserTurn(12, check)).action).toMatchObject({
    method: 'upi', amountMinor: 500, attested: true, downloadPdf: true });
  expect(requests).toEqual([]);
});
test.each(['cash', 'कैश', 'केश', 'online', 'ऑनलाइन', 'ऑन लाइन', 'यूपीआई', 'UPI'])('short manual reply %s requires a fresh quote', async reply => {
  const requests = plannerFixture();
  fixture.bills[0].lines[0].view.lineMinor = 5500;
  expect((await browserTurn(1, reply)).action).toBeUndefined();
  expect((await browserTurn(2, 'bill bana do')).question).toContain('₹55 हुए। कैश या ऑनलाइन?');
  expect((await browserTurn(3, reply)).action).toMatchObject({
    kind: 'payment_received', method: ['cash','कैश','केश'].includes(reply) ? 'cash' : 'upi',
    amountMinor: 5500, downloadPdf: true, fullVoicePayment: true, attested: true });
  expect((await browserTurn(4, reply)).action).toBeUndefined();
  expect(requests).toEqual([]);
});
test('a pause after a customer name targets only the following order', async () => {
  const requests = plannerFixture();
  expect((await browserTurn(1, 'रघु के नाम पर')).question).toContain('रघु');
  expect((await browserTurn(2, 'पांच की चीनी')).action.targetName).toBe('रघु');
  expect((await browserTurn(3, 'जीरा भी हटा दो')).action.lineId).toBe('line1');
  expect(requests).toEqual([]);
});

test('a cut named order does not send its next unaddressed fragment to the active bill', async () => {
  fixture.products = [loose('Atta', 'आटा'), loose('Coriander', 'धनिया'),
    loose('Chilli', 'मिर्ची'), ...['Milk|दूध पैकेट', 'Biscuit|बिस्कुट पैकेट', 'Salt|नमक पैकेट']
      .map((entry) => { const [name, alias] = entry.split('|'); return { _id: name, name, aliases: [alias],
        variants: [{ _id: name + '-packet', name: 'Packet', isActive: true }] }; })];
  const first = await browserTurn(7701, 'रम खिलावन के नाम पे 10 का आटा, 10 की धनिया, 10 की चीली, मिर्ची');
  const second = await browserTurn(7702, 'एक दूध पैकेट, एक बिस्कुट पैकेट, एक नमक पैकेट');
  expect(first).toMatchObject({ status: 'clarify', pending: { kind: 'repeat_named', target: 'रम खिलावन' } });
  expect(second).toMatchObject({ status: 'clarify', pending: { kind: 'repeat_named' } });
  expect(second.action).toBeUndefined();
  expect((await browserTurn(7703, 'अजय के नाम पर 10 का आटा')).action)
    .toMatchObject({ kind: 'add_items', targetName: 'अजय', items: [{ amountMinor: 1000 }] });
});

test('the corrected real Hindi clip can propose its full named basket through existing POS matching', async () => {
  fixture.products = [loose('Jeera', 'जीरा'), loose('Haldi', 'हल्दी'), loose('Sugar', 'चीनी'),
    loose('Besan', 'बेसन'), loose('Rice', 'चावल')];
  const result = await browserTurn(7704, 'अजय के नाम पे 5 का जीरा, 10 की हल्दी, 20 की चीनी, 10 का बेसन, 10 का चावल।');
  expect(result.action).toMatchObject({ kind: 'add_items', targetName: 'अजय',
    items: [500, 1000, 2000, 1000, 1000].map(amountMinor => ({ amountMinor })),
    resolvedItems: ['Jeera', 'Haldi', 'Sugar', 'Besan', 'Rice'].map(productId => ({ productId })) });
});
test('one unclear amount in the supplied named basket pauses all items and resumes after a numeric answer', async () => {
  fixture.products = [loose('Jeera', 'जीरा'), loose('Haldi', 'हल्दी'), loose('Sugar', 'चीनी'),
    loose('Besan', 'बेसन'), loose('Rice', 'चावल')];
  const heard = voiceNotes.notes[0].transcripts.groqLargeV3;
  const first = await browserTurn(7720, heard);
  expect(first).toMatchObject({ status: 'clarify', pending: { kind: 'quantity',
    productText: 'चीनी', basketAmount: true } });
  expect(first.action).toBeUndefined();
  expect((await browserTurn(7721, 'बीस की चीनी')).action).toBeUndefined();
  const resumed = await browserTurn(7722, 'बीस रुपये');
  expect(resumed).toMatchObject({ status: 'proposal', action: { kind: 'add_items', targetName: 'अजय',
    items: [500, 1000, 2000, 1000, 1000].map(amountMinor => ({ amountMinor })),
    resolvedItems: ['Jeera', 'Haldi', 'Sugar', 'Besan', 'Rice'].map(productId => ({ productId })) } });
  expect((await browserTurn(7722, 'बीस रुपये')).status).toBe('duplicate');
  fixture.state = null;
  const direct = await call(7731, heard);
  expect(direct.pending?.basketAmount).toBe(true);
  expect((await call(7732, 'बीस रुपये')).action?.items.map(item => item.amountMinor))
    .toEqual([500, 1000, 2000, 1000, 1000]);
});
test('a changed bill or ambiguous sugar catalog cannot resume the unclear named basket', async () => {
  fixture.products = [loose('Jeera', 'जीरा'), loose('Haldi', 'हल्दी'), loose('Sugar', 'चीनी'),
    loose('Besan', 'बेसन'), loose('Rice', 'चावल')];
  const heard = voiceNotes.notes[0].transcripts.groqLargeV3;
  expect((await browserTurn(7723, heard)).action).toBeUndefined();
  fixture.bills[0].version++;
  expect((await browserTurn(7724, 'बीस रुपये')).action).toBeUndefined();
  fixture.state = null;
  fixture.bills[0].version--;
  fixture.products.push(loose('Second Sugar', 'चीनी'));
  expect((await browserTurn(7725, heard)).action).toBeUndefined();
  expect((await browserTurn(7726, 'बीस रुपये')).action).toBeUndefined();
  fixture.state = null;
  fixture.products.pop();
  expect((await browserTurn(7727, heard)).pending?.basketAmount).toBe(true);
  fixture.products.push(loose('Second Sugar', 'चीनी'));
  expect((await browserTurn(7728, 'बीस रुपये')).action).toBeUndefined();
  fixture.state = null;
  fixture.products.pop();
  expect((await browserTurn(7729, heard)).pending?.basketAmount).toBe(true);
  fixture.state.pending.expiresAt = new Date(Date.now() - 1000).toISOString();
  expect((await browserTurn(7730, 'बीस रुपये')).action).toBeUndefined();
  expect(fixture.state.pending).toBeNull();
});
test('supplied follow-up notes preserve uncertain products and read the named bill without a write action', async () => {
  const [, named, question] = voiceNotes.notes;
  fixture.products = [loose('Atta', 'आटा'), loose('Coriander', 'धनिया'),
    loose('Chilli', 'मिर्ची'),
    { _id: 'Milk', name: 'Milk', aliases: ['दूध पैकेट'], variants: [{ _id: 'milk-packet', name: 'Packet' }] },
    { _id: 'Biscuit', name: 'Biscuit', aliases: ['बिस्कुट पैकेट'], variants: [{ _id: 'biscuit-packet', name: 'Packet' }] },
    { _id: 'Salt', name: 'Salt', aliases: ['नमक पैकेट'], variants: [{ _id: 'salt-packet', name: 'Packet' }] }];
  fixture.bills[0].displayName = 'राम खिलावन';
  for (const [index, provider] of ['gemini3Flash', 'whisperLargeV3'].entries()) {
    fixture.state = null;
    const second = await browserTurn(7705 + index * 2, named.transcripts[provider]);
    expect(second).toMatchObject({ status: 'clarify' });
    expect(second.action).toBeUndefined();
    fixture.state = null;
    const third = await browserTurn(7706 + index * 2, question.transcripts[provider]);
    expect(third).toMatchObject({ status: 'proposal', action: { kind: 'read_bill',
      destination: { id: String(fixture.bills[0]._id), version: fixture.bills[0].version } } });
    expect(fixture.state.recentAction).toBeUndefined();
  }
});

test('a named mixed basket uses the catalog alias and preserves amount versus packet count', async () => {
  const named = voiceNotes.notes[1];
  fixture.products = [loose('Atta', 'आटा'), loose('Coriander', 'धनिया'),
    loose('Chilli', 'मिर्ची', 'चिल्ली मिर्ची'),
    { _id: 'Milk', name: 'Milk', aliases: ['दूध पैकेट'], variants: [{ _id: 'milk-packet', name: 'Packet' }] },
    { _id: 'Biscuit', name: 'Biscuit', aliases: ['बिस्कुट पैकेट'], variants: [{ _id: 'biscuit-packet', name: 'Packet' }] },
    { _id: 'Salt', name: 'Salt', aliases: ['नमक पैकेट'], variants: [{ _id: 'salt-packet', name: 'Packet' }] }];
  const result = await browserTurn(7710, named.transcripts.gemini3Flash);
  expect(result.action).toMatchObject({ kind: 'add_items', targetName: 'राम खिलावन',
    items: [{ amountMinor: 1000 }, { amountMinor: 1000 }, { amountMinor: 1000 },
      { quantity: 1 }, { quantity: 1 }, { quantity: 1 }],
    resolvedItems: ['Atta', 'Coriander', 'Chilli', 'Milk', 'Biscuit', 'Salt']
      .map(productId => ({ productId })) });
  expect((await browserTurn(7711, named.transcripts.gemini3Flash)).status).toBe('duplicate');
});
test('a named mixed basket can translate one unfamiliar compound label without changing its other items', async () => {
  const named = voiceNotes.notes[1];
  const requests = plannerFixture({ matches: [{ heard: 'चिल्ली मिर्ची', english: 'Chilli',
    hindi: 'मिर्ची', alternative: '' }] });
  fixture.products = [loose('Atta', 'आटा'), loose('Coriander', 'धनिया'), loose('Chilli', 'मिर्ची'),
    { _id: 'Milk', name: 'Milk', aliases: ['दूध पैकेट'], variants: [{ _id: 'milk-packet', name: 'Packet' }] },
    { _id: 'Biscuit', name: 'Biscuit', aliases: ['बिस्कुट पैकेट'], variants: [{ _id: 'biscuit-packet', name: 'Packet' }] },
    { _id: 'Salt', name: 'Salt', aliases: ['नमक पैकेट'], variants: [{ _id: 'salt-packet', name: 'Packet' }] }];
  const result = await browserTurn(7712, named.transcripts.gemini3Flash);
  expect(result.action).toMatchObject({ kind: 'add_items', targetName: 'राम खिलावन',
    items: [{ amountMinor: 1000 }, { amountMinor: 1000 }, { amountMinor: 1000 },
      { quantity: 1 }, { quantity: 1 }, { quantity: 1 }],
    resolvedItems: ['Atta', 'Coriander', 'Chilli', 'Milk', 'Biscuit', 'Salt']
      .map(productId => ({ productId })) });
  expect(requests).toEqual([{ names: ['चिल्ली मिर्ची'] }]);
});
test('a compound product is not guessed when the catalog or translation is unclear', async () => {
  const named = voiceNotes.notes[1];
  const requests = plannerFixture(
    { matches: [{ heard: 'चिल्ली मिर्ची', english: 'Other chilli', hindi: 'दूसरी मिर्ची', alternative: '' }] },
    { matches: [{ heard: 'चिल्ली मिर्ची', english: 'Chilli', hindi: 'मिर्ची', alternative: '' }] },
  );
  fixture.products = [loose('Atta', 'आटा'), loose('Coriander', 'धनिया'), loose('Chilli', 'मिर्ची'),
    { _id: 'Milk', name: 'Milk', aliases: ['दूध पैकेट'], variants: [{ _id: 'milk-packet', name: 'Packet' }] },
    { _id: 'Biscuit', name: 'Biscuit', aliases: ['बिस्कुट पैकेट'], variants: [{ _id: 'biscuit-packet', name: 'Packet' }] },
    { _id: 'Salt', name: 'Salt', aliases: ['नमक पैकेट'], variants: [{ _id: 'salt-packet', name: 'Packet' }] }];
  const missing = await browserTurn(7713, named.transcripts.gemini3Flash);
  expect(missing.status).toBe('clarify');
  expect(missing.action).toBeUndefined();
  fixture.state = null;
  fixture.products.push(loose('Second Chilli', 'मिर्ची'));
  const ambiguous = await browserTurn(7714, named.transcripts.gemini3Flash);
  expect(ambiguous.status).toBe('clarify');
  expect(ambiguous.action).toBeUndefined();
  expect(requests).toEqual([{ names: ['चिल्ली मिर्ची'] }, { names: ['चिल्ली मिर्ची'] }]);
});
test('keeps an incomplete named order pending for one missing label only', async () => {
  const requests = plannerFixture();
  fixture.products.push(loose('Haldi', 'हल्दी'), loose('Atta', 'आटा'));
  const first = await browserTurn(1, unfinished);
  expect(first.question).toContain('आखिरी ₹5');
  expect(first.action).toBeUndefined();
  expect((await browserTurn(2, 'का आता')).action).toMatchObject({ targetName: 'रामखेलावन',
    items: ['जीरा', 'हल्दी', 'चीनी', 'आटा'].map(productText => ({ productText, amountMinor: 500 })) });
  expect(requests).toEqual([]);
});
test('an intervening manual bill edit invalidates the named order fragment', async () => {
  plannerFixture();
  fixture.products.push(loose('Haldi', 'हल्दी'));
  expect((await browserTurn(1, unfinished)).pending.kind).toBe('missing_product');
  fixture.bills[0].version++;
  expect((await browserTurn(2, 'हल्दी')).action?.kind).not.toBe('add_items');
});
test('AI receives only the unfamiliar label in a named order', async () => {
  const requests = plannerFixture({ matches: [{ heard: 'शकर', english: 'Sugar', hindi: 'चीनी', alternative: '' }] });
  const result = await browserTurn(1, 'रामखेलावन के नाम पर दस की शकर');
  expect(result.action).toMatchObject({ targetName: 'रामखेलावन', resolvedItems: [{ productId: 'Sugar' }] });
  expect(requests).toEqual([{ names: ['शकर'] }]);
});
test('a paid name timeout preserves the named basket until a validated reply', async () => {
  plannerFixture();
  vi.stubEnv('VOICE_PAID_TEXT', 'openai/gpt-4.1-nano');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('slow', 'TimeoutError'); }));
  const pending = await browserTurn(1, 'राम के नाम पर दस का जीरा पांच की शकर');
  expect(pending.status).toBe('clarify');
  expect(pending.question).toContain('शकर');
  const answer = await browserTurn(2, 'चीनी');
  expect(answer.action).toMatchObject({ targetName: 'राम', items: [
    { productText: 'जीरा', amountMinor: 1000 }, { productText: 'चीनी', amountMinor: 500 }] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('non-browser audio keeps one unfamiliar product in a named basket for a spoken correction', async () => {
  const named = voiceNotes.notes[1].transcripts.gemini3Flash;
  fixture.products = [loose('Atta', 'आटा'), loose('Coriander', 'धनिया'), loose('Chilli', 'मिर्ची'),
    ...['Milk|दूध पैकेट', 'Biscuit|बिस्कुट पैकेट', 'Salt|नमक पैकेट'].map(value => {
      const [name, alias] = value.split('|');
      return { _id: name, name, aliases: [alias], variants: [{ _id: name + '-packet', name: 'Packet', isActive: true }] };
    })];
  const first = await call(7901, named);
  expect(first).toMatchObject({ status: 'clarify', pending: { kind: 'missing_product' } });
  expect(first.action).toBeUndefined();
  expect(fixture.productFilter).toMatchObject({ tenantId: 'store1', isActive: true });
  expect((await call(7902, 'मिर्ची या चीनी')).action).toBeUndefined();
  const answer = await call(7903, 'मिर्ची');
  expect(answer).toMatchObject({ status: 'proposal', action: { kind: 'add_items', targetName: 'राम खिलावन',
    resolvedItems: ['Atta', 'Coriander', 'Chilli', 'Milk', 'Biscuit', 'Salt']
      .map(productId => ({ productId })) } });
  expect(answer.action.items.map(item => item.amountMinor ?? item.quantity)).toEqual([1000, 1000, 1000, 1, 1, 1]);
  expect((await call(7903, 'मिर्ची')).status).toBe('duplicate');

  fixture.state = null;
  expect((await call(7904, named)).pending?.kind).toBe('missing_product');
  fixture.products.push(loose('Second Chilli', 'मिर्ची'));
  expect((await call(7905, 'मिर्ची')).action).toBeUndefined();
  fixture.products.pop();

  fixture.state = null;
  expect((await call(7906, named)).pending?.kind).toBe('missing_product');
  fixture.bills[0].version++;
  expect((await call(7907, 'मिर्ची')).action).toBeUndefined();
  fixture.bills[0].version--;

  fixture.state = null;
  expect((await call(7908, named)).pending?.kind).toBe('missing_product');
  fixture.state.pending.expiresAt = new Date(Date.now() - 1000).toISOString();
  expect((await call(7909, 'मिर्ची')).action).toBeUndefined();
  expect(fixture.state.pending).toBeNull();

  fixture.state = null;
  expect((await call(7910, voiceNotes.notes[1].transcripts.groqLargeV3)).action).toBeUndefined();
});
test('product-first piece counts support named orders and avoid collisions', async () => {
  const requests = plannerFixture();
  fixture.products.push({ _id: 'rusk', name: 'Rusk', variants: [{ _id: 'r', name: '1 piece' }] });
  expect((await browserTurn(1, 'राम के नाम पर रिस्क एक पीस')).action).toMatchObject({
    targetName: 'राम', items: [{ quantity: 1 }], resolvedItems: [{ productId: 'rusk' }] });
  fixture.products.push({ _id: 'risk', name: 'Risk', variants: [{ _id: 'r2', name: '1 piece' }] });
  expect((await browserTurn(2, 'risk 1 piece')).action).toBeUndefined();
  expect(requests).toEqual([]);
});

test('fast browser asks for loose units, keeps the list and validates the answer', async () => {
  const requests = plannerFixture();
  fixture.products.push(loose('Coriander', 'धनिया'), loose('Atta', 'आटा'));
  const say = (n, text) => understandVoiceUtterance({ ...base, fastBrowser: true, text,
    utteranceId: '22345678-1234-1234-1234-' + String(n).padStart(12, '0') });
  expect((await say(1, '10 का धनिया एक आता')).question).toContain('आटा');
  const reply = await say(2, 'बीस रुपये');
  expect(reply.action.items).toMatchObject([{ productText: 'धनिया', amountMinor: 1000 },
    { productText: 'आटा', amountMinor: 2000 }]);
  expect((await say(3, 'एक धनिया')).question).toContain('धनिया');
  expect((await say(4, 'हाँ')).action).toBeUndefined();
  expect(requests).toEqual([]);
});

test('clear conversational addition is local, negation and mixed deletion do not become orders', async () => {
  const requests = plannerFixture();
  const say = (n, text) => understandVoiceUtterance({ ...base, fastBrowser: true, text,
    utteranceId: '32345678-1234-1234-1234-' + String(n).padStart(12, '0') });
  expect((await say(1, 'भैया इसमें बीस की चीनी भी डाल देना')).action.items[0].amountMinor).toBe(2000);
  expect((await say(2, 'केशव के नाम पर पांच का जीरा मत डालो')).action).toBeUndefined();
  expect((await say(3, 'केशव के नाम पर पांच का जीरा 10 की चीनी हटा दो')).action).toBeUndefined();
  expect(requests).toEqual([]);
});

test('free-form Hindi multi-item speech uses one structured decision and tenant catalog validation', async () => {
  fixture.products = [loose('Jeera', 'जीरा'), loose('Haldi', 'हल्दी')];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/planner');
  vi.stubEnv('VOICE_PAID_TEXT', 'openai/gpt-oss-20b');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const decision = { t: 'अजय', ok: true, items: [
    { p: 'जीरा', n: 'पाँच', k: 'a' }, { p: 'हल्दी', n: 'दस', k: 'a' },
  ] };
  const requests = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop',
      message: { content: JSON.stringify(decision) } }] }) };
  }));
  const result = await browserTurn(901, 'अजय के लिए जीरा पाँच रुपये का रख दो और हल्दी दस रुपये की जोड़ देना');
  expect(result.action).toMatchObject({ kind: 'add_items', targetName: 'अजय',
    items: [{ productText: 'जीरा', amountMinor: 500 }, { productText: 'हल्दी', amountMinor: 1000 }],
    resolvedItems: [{ productId: 'Jeera' }, { productId: 'Haldi' }] });
  expect(requests).toHaveLength(1);
  expect(requests[0].messages[1].content).not.toContain('productId');
  const withoutConnector = await browserTurn(902, 'अजय के लिए जीरा पाँच रुपये का रख दो हल्दी दस रुपये की जोड़ देना');
  expect(withoutConnector.action).toMatchObject({ targetName: 'अजय', items: [
    { productText: 'जीरा', amountMinor: 500 }, { productText: 'हल्दी', amountMinor: 1000 },
  ] });
  expect(requests).toHaveLength(2);
  decision.items[0].n = 'पाँच रुपये';
  decision.items[1].n = 'दस रुपये';
  expect((await browserTurn(903, 'अजय के लिए जीरा पाँच रुपये का रख दो और हल्दी दस रुपये की जोड़ देना')).action)
    .toMatchObject({ items: [{ amountMinor: 500 }, { amountMinor: 1000 }] });
});

test('natural speech planner refuses missing, omitted or invented item evidence', async () => {
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/planner');
  vi.stubEnv('VOICE_PAID_TEXT', 'openai/gpt-oss-20b');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  const products = [loose('Jeera', 'जीरा'), loose('Sugar', 'चीनी'), loose('Haldi', 'हल्दी')];
  const probe = (text, decision) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ choices: [
      { finish_reason: 'stop', message: { content: JSON.stringify(decision) } },
    ] }) })));
    return withIntentBudget(() => interpretSpokenListWithProvider(text, products), true);
  };
  const heard = 'अजय के नाम पर 5 का जीरा, 10 की हल्दी, पीस की चीनी';
  expect(await probe(heard, { t: 'अजय', ok: true, items: [
    { p: 'जीरा', n: '5', k: 'a' }, { p: 'हल्दी', n: '10', k: 'a' },
    { p: 'चीनी', n: 'पीस', k: 'a' },
  ] })).toBeNull();
  expect(await probe(heard, { t: 'अजय', ok: true, items: [
    { p: 'जीरा', n: '5', k: 'a' }, { p: 'हल्दी', n: '10', k: 'a' },
  ] })).toBeNull();
  expect(await probe('राम के नाम पर 10 का जीरा और एक दूध पैकेट', { t: 'राम', ok: true,
    items: [{ p: 'जीरा', n: '10', k: 'c' }, { p: 'दूध', n: 'एक', k: 'c' }] })).toBeNull();
  expect(await probe('अजय के नाम पर 5 का जीरा और 10 की हल्दी', { t: 'रमेश', ok: true,
    items: [{ p: 'जीरा', n: '5', k: 'a' }, { p: 'हल्दी', n: '10', k: 'a' }] })).toBeNull();
  expect(await probe('अजय के नाम पर 5 का जीरा और 10 की हल्दी', { t: 'अजय', ok: true,
    items: [{ p: 'Jeera', n: '5', k: 'a' }, { p: 'हल्दी', n: '10', k: 'a' }] })).toBeNull();
  expect(await probe('अजय को जीरा पाँच, हल्दी दस रुपये की', { t: 'अजय', ok: true,
    items: [{ p: 'जीरा', n: 'पाँच', k: 'a' }, { p: 'हल्दी', n: 'दस', k: 'a' }] })).toBeNull();
});

test('the supplied Groq audio transcripts clarify uncertain writes and read only the named bill', async () => {
  const [ajay, named, inquiry] = voiceNotes.notes;
  fixture.products = [loose('Jeera', 'जीरा'), loose('Haldi', 'हल्दी'),
    loose('Sugar', 'चीनी'), loose('Besan', 'बेसन'), loose('Rice', 'चावल'),
    loose('Atta', 'आटा'), loose('Coriander', 'धनिया'), loose('Chilli', 'मिर्ची'),
    ...['Milk|दूध पैकेट', 'Biscuit|बिस्कुट पैकेट', 'Salt|नमक पैकेट'].map(entry => {
      const [name, alias] = entry.split('|');
      return { _id: name, name, aliases: [alias], variants: [{ _id: name + '-pack', name: 'Packet' }] };
    })];
  const missingAmount = await browserTurn(9901, ajay.transcripts.groqLargeV3);
  expect(missingAmount.status).toBe('clarify');
  expect(missingAmount.action).toBeUndefined();
  fixture.state = null;
  const unclearProduct = await browserTurn(9902, named.transcripts.groqLargeV3);
  expect(unclearProduct.status).toBe('clarify');
  expect(unclearProduct.action).toBeUndefined();
  fixture.state = null;
  const clearBasket = await browserTurn(9905, ajay.transcripts.openrouterWavCatalogPrompt);
  expect(clearBasket).toMatchObject({ status: 'proposal', action: { kind: 'add_items',
    targetName: 'अजय', items: [500, 1000, 2000, 1000, 1000]
      .map(amountMinor => ({ amountMinor })) } });
  fixture.state = null;
  const unclearWavProduct = await browserTurn(9906, named.transcripts.openrouterWavCatalogPrompt);
  expect(unclearWavProduct.status).toBe('clarify');
  expect(unclearWavProduct.action).toBeUndefined();
  fixture.state = null;
  fixture.bills = [
    { _id: 'ajay', version: 2, active: true, status: 'open', displayName: 'अजय', lines: [] },
    { _id: 'ram', version: 4, active: false, status: 'held', displayName: 'राम खिलावन', lines: [] },
  ];
  const answer = await browserTurn(9903, inquiry.transcripts.groqLargeV3);
  expect(answer).toMatchObject({ status: 'proposal', action: { kind: 'read_bill',
    destination: { id: 'ram', version: 4 } } });
  expect(fixture.state.recentAction).toBeUndefined();
  fixture.state = null;
  const wavAnswer = await browserTurn(9907, inquiry.transcripts.openrouterWavCatalogPrompt);
  expect(wavAnswer).toMatchObject({ status: 'proposal', action: { kind: 'read_bill',
    destination: { id: 'ram', version: 4 } } });
  fixture.state = null;
  fixture.bills.push({ _id: 'ram2', version: 1, active: false, status: 'held',
    displayName: 'राम कुमार', lines: [] });
  const ambiguous = await browserTurn(9904, inquiry.transcripts.groqLargeV3);
  expect(ambiguous.status).toBe('clarify');
  expect(ambiguous.action).toBeUndefined();
});
