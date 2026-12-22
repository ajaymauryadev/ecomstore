import process from 'node:process';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test('owner speech adds ₹20 शक्कर to the tenant Sugar (चीनी) draft', async ({ page, storefront }) => {
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq', VOICE_STT_MODEL: 'whisper-large-v3',
    VOICE_GROQ_FREE_VERIFIED: 'true', VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8',
    GROQ_API_KEY: 'fixture', RETAIL_INTENT_LLM_ENABLED: 'false' };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, settings);
  globalThis.fetch = (url, options) => String(url).includes('/audio/transcriptions') ?
    Promise.resolve({ ok: true, json: async () => ({ text: 'बीस रुपये की शक्कर' }) }) : originalFetch(url, options);
  try {
    const login = { email: 'sugar-voice@example.com', password: 'SugarVoice123!' };
    const { store } = await storefront.seedStore('sugar-voice', login);
    const sugar = await storefront.Product.create({ tenantId: store._id, name: 'Sugar', aliases: ['चीनी'], variants: [{
      name: 'Loose', unit: 'gram', retailPrice: 45, stock: 1000000,
      measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
        rate: { basisQuantityBase: 1000000, retailMinor: 4500 } },
    }] });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: null });
      window.vad = { MicVAD: { new: async options => {
        window.emitSpeech = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: login })).status()).toBe(200);
    await page.goto(`${storefront.origin}/store/pos?live=1`);
    await page.getByLabel('Allow speech processing for this sale.').click();
    await page.locator('.pos-live-mobile-bar').getByRole('button', { name: 'Start voice billing' }).click();
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.emitSpeech());
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id, active: true }))?.totals.grandTotalMinor).toBe(2000);
    const bill = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
    expect(bill.lines).toHaveLength(1);
    expect(String(bill.lines[0].productId)).toBe(String(sugar._id));
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
