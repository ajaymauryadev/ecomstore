import process from 'node:process';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test('unclear named five-item audio waits for one amount and saves the whole basket once', async ({ page, storefront }) => {
  const note = JSON.parse(await readFile(new URL('../../server/test/fixtures/voice-notes/cases.json', import.meta.url), 'utf8')).notes[0];
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq', VOICE_STT_MODEL: 'whisper-large-v3',
    VOICE_GROQ_FREE_VERIFIED: 'true', VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8',
    GROQ_API_KEY: 'fixture', RETAIL_INTENT_LLM_ENABLED: 'false' };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  const transcripts = [note.transcripts.groqLargeV3, 'बीस रुपये'];
  Object.assign(process.env, settings);
  globalThis.fetch = (url, options) => String(url).includes('/audio/transcriptions') ?
    Promise.resolve({ ok: true, json: async () => ({ text: transcripts.shift() }) }) : originalFetch(url, options);
  try {
    const login = { email: 'amount-followup@example.com', password: 'VoiceAmount123!' };
    const { store } = await storefront.seedStore('amount-followup', login);
    for (const [name, alias] of [['Jeera', 'जीरा'], ['Haldi', 'हल्दी'], ['Sugar', 'चीनी'],
      ['Besan', 'बेसन'], ['Rice', 'चावल']]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [{
        name: 'Loose', unit: 'gram', retailPrice: 100, stock: 100000000,
        measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
          rate: { basisQuantityBase: 1000000, retailMinor: 10000 } },
      }] });
    }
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
    await expect(page.locator('.pos-command-feedback')).toContainText('चीनी कितने रुपये');
    expect(await storefront.CounterBill.countDocuments({ tenantId: store._id })).toBe(0);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    await page.evaluate(() => window.emitSpeech());
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id,
      displayName: 'अजय' }))?.lines.length).toBe(5);
    const bill = await storefront.CounterBill.findOne({ tenantId: store._id, displayName: 'अजय' });
    expect(bill.lines.map(line => line.amountMinor)).toEqual([500, 1000, 2000, 1000, 1000]);
    expect(bill.totals.grandTotalMinor).toBe(5500);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    expect(transcripts).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
