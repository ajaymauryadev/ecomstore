/* global process, Buffer */
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test('Gemini POS audio keeps consecutive named basket fragments in the existing bill engine', async ({ page, storefront }) => {
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'openrouter_gemini', VOICE_PAID_HINDI: 'true',
    OPENROUTER_API_KEY: 'fixture-key', RETAIL_INTENT_LLM_ENABLED: 'false' };
  const before = { ...process.env };
  const original = globalThis.fetch;
  const calls = [];
  const transcripts = [
    'अजय के नाम पे 5 का जीरा, 10 की हल्दी, 20 की चीनी, 10 का बेसन, 10 का चावल।',
    'रामखिलावन के नाम पे 10 का आटा, 10 की धनिया, 10 की मिर्ची।',
    '१ दूध पैकेट\n१ बिस्कुट पैकेट\n१ नमक पैकेट',
  ];
  Object.assign(process.env, settings);
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://openrouter.ai/')) return original(url, options);
    calls.push(url);
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    const payload = JSON.parse(options.body);
    expect(payload.model).toBe('google/gemini-3-flash-preview');
    expect(payload.provider.zdr).toBe(true);
    expect(Buffer.from(payload.messages[0].content[1].input_audio.data, 'base64').toString('ascii', 0, 4)).toBe('RIFF');
    return { ok: true, json: async () => ({ choices: [{ message: { content: transcripts[calls.length - 1] } }] }) };
  };
  try {
    const login = { email: 'operator@example.com', password: 'TestVoice123!' };
    const { store } = await storefront.seedStore('gemini-voice', login);
    for (const [name, alias, retailPrice] of [['Jeera', 'जीरा', 400], ['Haldi', 'हल्दी', 240],
      ['Sugar', 'चीनी', 45], ['Besan', 'बेसन', 90], ['Rice', 'चावल', 60],
      ['Atta', 'आटा', 50], ['Coriander', 'धनिया', 80], ['Chilli', 'मिर्ची', 120]]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [{
        name: 'Loose', unit: 'gram', retailPrice, stock: 100000000,
        measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
          rate: { basisQuantityBase: 1000000, retailMinor: retailPrice * 100 } },
      }] });
    }
    for (const [name, alias, retailPrice] of [['Milk', 'दूध पैकेट', 25],
      ['Biscuit', 'बिस्कुट पैकेट', 10], ['Salt', 'नमक पैकेट', 20]]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [
        { name: 'Packet', unit: 'piece', retailPrice, stock: 100 },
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
    await expect(page.getByText(/OpenRouter से Gemini/)).toBeVisible();
    await page.getByLabel(/OpenRouter से Gemini/).click();
    await page.getByRole('button', { name: 'Start voice billing', exact: true }).click();
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('अजय');
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    const bill = await storefront.CounterBill.findOne({ tenantId: store._id, displayName: 'अजय' });
    expect(bill.lines.map(line => line.view.lineMinor)).toEqual([500, 1000, 2000, 1000, 1000]);
    expect(bill.totals.grandTotalMinor).toBe(5500);
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('रामखिलावन');
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.clip());
    await expect(page.locator('.pos-command-feedback')).toContainText('नमक पैकेट');
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    const continued = await storefront.CounterBill.findOne({ tenantId: store._id, displayName: 'रामखिलावन' });
    expect(continued.lines.map(line => line.view.lineMinor)).toEqual([1000, 1000, 1000, 2500, 1000, 2000]);
    expect(continued.totals.grandTotalMinor).toBe(8500);
    expect(calls).toHaveLength(3);
  } finally {
    globalThis.fetch = original;
    for (const key of Object.keys(settings)) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  }
});
