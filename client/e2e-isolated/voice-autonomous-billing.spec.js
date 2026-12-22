import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test.describe.configure({ timeout: 120000 });

for (const width of [390, 1440]) test(`natural voice at ${width}px adds, removes, completes an unpaid bill and downloads its PDF without follow-up questions`, async ({ page, storefront }) => {
  const names = ['VOICE_ENABLED', 'VOICE_STT_PROVIDER', 'VOICE_STT_MODEL', 'VOICE_GROQ_FREE_VERIFIED',
    'VOICE_GROQ_DAILY_REQUESTS', 'VOICE_GROQ_MINUTE_REQUESTS', 'GROQ_API_KEY', 'RETAIL_INTENT_LLM_ENABLED'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq',
    VOICE_STT_MODEL: 'whisper-large-v3', VOICE_GROQ_FREE_VERIFIED: 'true',
    VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8',
    GROQ_API_KEY: 'isolated-test-key', RETAIL_INTENT_LLM_ENABLED: 'false' });
  const transcripts = ['1 Pickup Test Rice', 'Pickup Test Rice hatao', '1 Pickup Test Rice',
    'bill complete karke pdf nikalo'];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => String(url).includes('/audio/transcriptions') ?
    Promise.resolve({ ok: true, json: async () => ({ text: transcripts.shift() }) }) : originalFetch(url, options);
  try {
    const email = `voice-autonomous-${width}@example.com`, password = 'VoiceAutonomous123!';
    const { store, product } = await storefront.seedStore(`voice-autonomous-${width}`, { email, password });
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => {
      const track = { stop() {} };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: null });
      window.vad = { MicVAD: { new: async (options) => {
        window.__emitSpeech = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, {
      data: { email, password } })).status()).toBe(200);
    await page.goto(`${storefront.origin}/store/pos?live=1`);
    await page.getByLabel('Allow speech processing for this sale.').click();
    if (width === 390) await page.locator('.pos-live-mobile-bar').getByRole('button', { name: 'Start voice billing' }).click();
    else await page.locator('.pos-voice-toggle').click();
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.__emitSpeech());
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id, active: true }))?.lines.length).toBe(1);
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.__emitSpeech());
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id, active: true }))?.lines.length).toBe(0);
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.__emitSpeech());
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id, active: true }))?.lines.length).toBe(1);
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    const downloadEvent = page.waitForEvent('download', { timeout: 20000 });
    await page.evaluate(() => window.__emitSpeech());
    const download = await downloadEvent.catch(async (error) => {
      const receipt = page.getByRole('dialog', { name: 'Bill Generated' });
      console.log('voice pdf diagnostics', JSON.stringify({ receiptVisible: await receipt.isVisible(),
        alerts: await page.getByRole('alert').allTextContents(),
        feedback: await page.locator('.pos-command-feedback').allTextContents() }));
      throw error;
    });
    const pdf = await readFile(await download.path());
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(1000);
    const order = await storefront.Order.findOne({ tenantId: store._id });
    expect(order.paymentStatus).toBe('pending');
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(1);
    expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(99);
    expect(transcripts).toEqual([]);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) if (previous[name] === undefined) delete process.env[name];
    else process.env[name] = previous[name];
  }
});
