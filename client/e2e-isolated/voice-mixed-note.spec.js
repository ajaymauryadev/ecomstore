/* global process, Buffer */
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test('named voice note can be read, rephrased add and remove, then paid after a quote', async ({ page, storefront }) => {
  const note = JSON.parse(await readFile(new URL('../../server/test/fixtures/voice-notes/cases.json', import.meta.url), 'utf8')).notes[1];
  const question = JSON.parse(await readFile(new URL('../../server/test/fixtures/voice-notes/cases.json', import.meta.url), 'utf8')).notes[2];
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'openrouter_gemini', VOICE_PAID_HINDI: 'true',
    OPENROUTER_API_KEY: 'fixture-key', RETAIL_INTENT_LLM_ENABLED: 'true',
    RETAIL_INTENT_PROVIDER: 'openrouter', RETAIL_INTENT_MODEL: 'scaledown/toolcall-fast:free',
    VOICE_PAID_TEXT: 'openai/gpt-oss-20b' };
  const before = { ...process.env };
  const original = globalThis.fetch;
  const calls = [];
  const transcripts = [note.transcripts.gemini3Flash, question.transcripts.groqLargeV3,
    'उस बिल में कितने आइटम हैं?',
    'इस बिल में कौन-कौन से आइटम हैं?',
    'भैया राम खिलावन के बिल में दस रुपये का आटा रख दीजिए',
    'दूध पैकेट अब नहीं चाहिए, बिल से निकाल दीजिए',
    'राम खिलावन के बिल में दस रुपये का आटा जोड़ दो और कुल बताओ', 'बिल बना दो',
    'पेमेंट कैश में रिसीव हो गया'];
  let audioCount = 0;
  Object.assign(process.env, settings);
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://openrouter.ai/')) return original(url, options);
    const payload = JSON.parse(options.body);
    calls.push(payload.model);
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    if (payload.model === 'google/gemini-3-flash-preview') {
      expect(Buffer.from(payload.messages[0].content[1].input_audio.data, 'base64').toString('ascii', 0, 4)).toBe('RIFF');
      return { ok: true, json: async () => ({ choices: [{ message: { content: transcripts[audioCount++] } }] }) };
    }
    expect(payload.model).toBe('openai/gpt-oss-20b');
    const input = JSON.parse(payload.messages[1].content);
    const decision = input.names ? { matches: [
      { heard: 'चिल्ली मिर्ची', english: 'Chilli', hindi: 'मिर्ची', alternative: '' },
    ] } : input.text?.includes('आटा रख') || input.text?.includes('आटा जोड़') ?
      { op: 'add', product: 'आटा', row: 0 } :
      input.text?.includes('दूध पैकेट') ? { op: 'remove', product: 'दूध पैकेट', row: 4 } :
        { method: 'cash', methodSpan: 'कैश', receiptSpan: 'रिसीव हो गया' };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(decision) } }] }) };
  };
  try {
    const login = { email: 'mixed-voice@example.com', password: 'TestVoice123!' };
    const { store } = await storefront.seedStore('mixed-voice', login);
    for (const [name, alias, price] of [['Atta', 'आटा', 50], ['Coriander', 'धनिया', 80],
      ['Chilli', 'मिर्ची', 120]]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [{
        name: 'Loose', unit: 'gram', retailPrice: price, stock: 100000000,
        measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
          rate: { basisQuantityBase: 1000000, retailMinor: price * 100 } },
      }] });
    }
    for (const [name, alias, price] of [['Milk', 'दूध पैकेट', 25], ['Biscuit', 'बिस्कुट पैकेट', 10],
      ['Salt', 'नमक पैकेट', 20]]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [
        { name: 'Packet', unit: 'piece', retailPrice: price, stock: 100 },
      ] });
    }
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
      window.vad = { MicVAD: { new: async options => {
        window.clip = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
        speak: speech => speech.onend(), cancel() {} } });
    });
    expect((await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: login })).status()).toBe(200);
    await page.goto(storefront.origin + '/store/pos');
    await page.getByLabel(/OpenRouter से Gemini/).click();
    await page.getByRole('button', { name: 'Start voice billing', exact: true }).click();
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('राम खिलावन');
    await expect.poll(() => calls, { timeout: 10000 }).toEqual([
      'google/gemini-3-flash-preview', 'openai/gpt-oss-20b',
    ]);
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id,
      displayName: 'राम खिलावन' }))?.lines.length, { timeout: 10000 }).toBe(6);
    const bill = await storefront.CounterBill.findOne({ tenantId: store._id, displayName: 'राम खिलावन' });
    expect(bill.lines.map(line => line.view.lineMinor)).toEqual([1000, 1000, 1000, 2500, 1000, 2000]);
    expect(bill.lines.slice(0, 3).every(line => line.amountMinor === 1000)).toBe(true);
    expect(bill.lines.slice(3).map(line => line.qty)).toEqual([1, 1, 1]);
    expect(bill.totals.grandTotalMinor).toBe(8500);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    expect(calls).toEqual(['google/gemini-3-flash-preview', 'openai/gpt-oss-20b']);
    const beforeRead = { version: bill.version, actions: bill.actions.length };
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('6 आइटम');
    await expect(page.locator('.pos-command-feedback')).toContainText('कुल ₹85');
    await expect(page.locator('.pos-command-feedback')).toContainText('Atta लगभग 200 ग्राम, ₹10');
    await expect(page.locator('.pos-command-feedback')).not.toContainText('लाइन');
    await expect.poll(() => calls).toEqual([
      'google/gemini-3-flash-preview', 'openai/gpt-oss-20b', 'google/gemini-3-flash-preview',
    ]);
    const afterRead = await storefront.CounterBill.findById(bill._id);
    expect({ version: afterRead.version, actions: afterRead.actions.length }).toEqual(beforeRead);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    const { default: RetailConversation } = await import('../../server/src/models/RetailConversation.js');
    await expect.poll(async () => String((await RetailConversation.findOne({ tenantId: store._id }))
      ?.lastReadBill?.billId)).toBe(String(bill._id));
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('सुना: उस बिल में कितने आइटम हैं?');
    await expect(page.locator('.pos-command-feedback')).toContainText('6 आइटम');
    expect((await storefront.CounterBill.findById(bill._id)).version).toBe(beforeRead.version);
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('सुना: इस बिल में कौन-कौन से आइटम हैं?');
    await expect(page.locator('.pos-command-feedback')).toContainText('Atta लगभग 200 ग्राम, ₹10');
    await expect(page.locator('.pos-command-feedback')).not.toContainText('साफ कमांड');
    await expect.poll(() => calls).toEqual([
      'google/gemini-3-flash-preview', 'openai/gpt-oss-20b',
      'google/gemini-3-flash-preview', 'google/gemini-3-flash-preview', 'google/gemini-3-flash-preview',
    ]);
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    const afterSecondRead = await storefront.CounterBill.findById(bill._id);
    expect({ version: afterSecondRead.version, actions: afterSecondRead.actions.length }).toEqual(beforeRead);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    await page.evaluate(() => window.clip());
    await expect.poll(async () => (await storefront.CounterBill.findById(bill._id))?.totals.grandTotalMinor).toBe(9500);
    await page.evaluate(() => window.clip());
    await expect.poll(async () => (await storefront.CounterBill.findById(bill._id))?.totals.grandTotalMinor).toBe(7000);
    expect((await storefront.CounterBill.findById(bill._id)).lines.some(line => line.view.name === 'Milk')).toBe(false);
    await page.evaluate(() => window.clip());
    await expect.poll(async () => (await storefront.CounterBill.findById(bill._id))?.totals.grandTotalMinor).toBe(8000);
    await expect(page.locator('.pos-command-feedback')).toContainText('कुल 80 रुपये');
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('₹80');
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    await page.evaluate(() => window.clip());
    await expect.poll(async () => storefront.Order.countDocuments({ tenantId: store._id })).toBe(1);
    const finished = await storefront.CounterBill.findById(bill._id);
    expect(finished.status).toBe('finalized');
    expect(finished.totals.grandTotalMinor).toBe(8000);
    const order = await storefront.Order.findOne({ tenantId: store._id });
    expect(order.paymentStatus).toBe('paid');
    expect(order.checkoutPayments.map(payment => [payment.method, payment.amount])).toEqual([['cash', 80]]);
    expect(audioCount).toBe(transcripts.length);
  } finally {
    globalThis.fetch = original;
    for (const key of Object.keys(settings)) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  }
});
