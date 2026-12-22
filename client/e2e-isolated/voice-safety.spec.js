import process from 'node:process';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

for (const role of ['owner', 'staff']) test(`${role} keeps the draft, stops the mic on quota and can still sell manually`, async ({ page, storefront }) => {
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq', VOICE_STT_MODEL: 'whisper-large-v3',
    VOICE_GROQ_FREE_VERIFIED: 'true', VOICE_GROQ_DAILY_REQUESTS: '1', VOICE_GROQ_MINUTE_REQUESTS: '8',
    GROQ_API_KEY: 'fixture', RETAIL_INTENT_LLM_ENABLED: 'false', ELEVENLABS_API_KEY: '' };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  const original = globalThis.fetch;
  let calls = 0;
  Object.assign(process.env, settings);
  globalThis.fetch = async (url, options) => {
    if (!String(url).includes('/audio/transcriptions')) return original(url, options);
    calls++;
    return { ok: true, json: async () => ({ text: 'उधार मत रखना' }) };
  };
  try {
    const email = `voice-safety-${role}@example.com`, password = 'VoiceSafety123!';
    const { store, product } = await storefront.seedStore(`voice-safety-${role}`, { email, password });
    if (role === 'staff') await storefront.User.create({ name: 'Voice Staff', email: 'staff-' + email,
      password, role, tenantId: store._id });
    await page.addInitScript(() => {
      window.micStopped = false;
      const track = { stop() { window.micStopped = true; } };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: null });
      window.vad = { MicVAD: { new: async (options) => {
        window.emitSpeech = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, {
      data: { email: role === 'staff' ? 'staff-' + email : email, password } })).status()).toBe(200);
    await page.goto(`${storefront.origin}/${role === 'staff' ? 'staff' : 'store'}/pos?live=1`);
    const add = page.getByRole('button', { name: /^Pickup Test Rice 1 kg .* add/ });
    await add.click();
    const bill = () => storefront.CounterBill.findOne({ tenantId: store._id, active: true }).lean();
    await expect.poll(async () => (await bill())?.lines.length).toBe(1);
    const before = await bill();
    await page.getByLabel('Allow speech processing for this sale.').click();
    const start = page.getByRole('button', { name: 'Start voice billing' });
    await expect(start).toBeEnabled();
    await start.click();
    const state = page.locator('.pos-voice-state');
    await expect(state).toHaveText('listening');
    await page.evaluate(() => window.emitSpeech());
    await expect(page.locator('.pos-command-feedback')).toContainText('उधार मत रखना');
    await expect(state).toHaveText('listening');
    await page.evaluate(() => window.emitSpeech());
    await expect(state).toHaveText('Voice unavailable');
    await expect(page.locator('.pos-voice-message')).toContainText('Daily speech limit reached. Use manual POS. Retry at');
    await expect(start).toBeDisabled();
    expect(await page.evaluate(() => window.micStopped)).toBe(true);
    expect(calls).toBe(1);
    expect(await bill()).toEqual(before);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    await page.reload();
    await expect(start).toBeDisabled();
    await expect(page.locator('.pos-voice-message')).toContainText('Daily speech limit reached');
    await add.click();
    await expect.poll(async () => (await storefront.Product.findById(product._id)).variants[0].stock).toBe(98);
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
