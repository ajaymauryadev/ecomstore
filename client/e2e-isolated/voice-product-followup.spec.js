/* global process, Buffer */
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test('named audio basket waits for one product correction before saving all six lines', async ({ page, storefront }) => {
  const note = JSON.parse(await readFile(new URL('../../server/test/fixtures/voice-notes/cases.json', import.meta.url), 'utf8')).notes[1];
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'openrouter_gemini', VOICE_PAID_HINDI: 'true',
    OPENROUTER_API_KEY: 'fixture-key', RETAIL_INTENT_LLM_ENABLED: 'false' };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const transcripts = [note.transcripts.gemini3Flash, 'मिर्ची'];
  Object.assign(process.env, settings);
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://openrouter.ai/')) return originalFetch(url, options);
    const payload = JSON.parse(options.body);
    expect(payload.model).toBe('google/gemini-3-flash-preview');
    expect(Buffer.from(payload.messages[0].content[1].input_audio.data, 'base64').toString('ascii', 0, 4)).toBe('RIFF');
    return { ok: true, json: async () => ({ choices: [{ message: { content: transcripts.shift() } }] }) };
  };
  try {
    const login = { email: 'product-followup@example.com', password: 'VoiceProduct123!' };
    const { store } = await storefront.seedStore('product-followup', login);
    for (const [name, alias, price] of [['Atta', 'आटा', 50], ['Coriander', 'धनिया', 80], ['Chilli', 'मिर्ची', 120]]) {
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
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: null });
      window.vad = { MicVAD: { new: async options => {
        window.clip = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: login })).status()).toBe(200);
    await page.goto(storefront.origin + '/store/pos?live=1');
    await page.getByLabel(/OpenRouter से Gemini/).click();
    await page.locator('.pos-live-mobile-bar').getByRole('button', { name: 'Start voice billing' }).click();
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('चिल्ली मिर्ची');
    expect(await storefront.CounterBill.countDocuments({ tenantId: store._id })).toBe(0);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    await page.evaluate(() => window.clip());
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id,
      displayName: 'राम खिलावन' }))?.lines.length).toBe(6);
    const bill = await storefront.CounterBill.findOne({ tenantId: store._id, displayName: 'राम खिलावन' });
    expect(bill.lines.map(line => line.view.lineMinor)).toEqual([1000, 1000, 1000, 2500, 1000, 2000]);
    expect(bill.totals.grandTotalMinor).toBe(8500);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    expect(transcripts).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
