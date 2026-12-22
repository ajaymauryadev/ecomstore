import process from 'node:process';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test.describe.configure({ timeout: 90000 });

test('a misheard Hindi command asks for confirmation and keeps the transcript after voice stops', async ({ page, storefront }) => {
  const names = ['VOICE_ENABLED', 'VOICE_STT_PROVIDER', 'VOICE_STT_MODEL', 'VOICE_GROQ_FREE_VERIFIED',
    'VOICE_GROQ_DAILY_REQUESTS', 'VOICE_GROQ_MINUTE_REQUESTS', 'GROQ_API_KEY', 'RETAIL_INTENT_LLM_ENABLED'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq',
    VOICE_STT_MODEL: 'whisper-large-v3', VOICE_GROQ_FREE_VERIFIED: 'true',
    VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8',
    GROQ_API_KEY: 'isolated-test-key', RETAIL_INTENT_LLM_ENABLED: 'false' });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => String(url).includes('/audio/transcriptions') ?
    Promise.resolve({ ok: true, json: async () => ({ text: 'बिस्रुके कि चीनी' }) }) : originalFetch(url, options);
  try {
    const email = 'voice-feedback@example.com', password = 'VoiceFeedback123!';
    const { store } = await storefront.seedStore('voice-feedback', { email, password });
    await page.setViewportSize({ width: 1536, height: 728 });
    await page.addInitScript(() => {
      window.speechSynthesis.speak = () => {}; // Keep the reply active to verify the controls.
      const track = { stop() {} };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
      window.vad = { MicVAD: { new: async (options) => {
        window.__emitSpeech = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, {
      data: { email, password } })).status()).toBe(200);
    await page.goto(`${storefront.origin}/store/pos?live=1`);
    await page.getByLabel('Allow speech processing for this sale.').click();
    await page.getByRole('button', { name: 'Start voice billing' }).click();
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.__emitSpeech());
    await expect(page.locator('.pos-command-feedback')).toContainText('क्या ₹20 की चीनी जोड़ूँ?');
    await expect(page.locator('.pos-command-feedback')).toContainText('सुना: बिस्रुके कि चीनी');
    const stop = page.getByRole('button', { name: 'Stop voice billing' });
    const interrupt = page.getByRole('button', { name: 'Interrupt reply' });
    await expect(interrupt).toBeVisible();
    await expect(page.locator('.pos-voice-message')).toBeHidden();
    expect((await page.locator('.pos-voice-bar').boundingBox()).height).toBeLessThan(110);
    for (const width of [1536, 1300, 1024, 393, 320]) {
      await page.setViewportSize({ width, height: 728 });
      await expect(interrupt).toBeInViewport();
      const state = await page.locator('.pos-voice-state').boundingBox();
      const controls = await page.locator('.pos-voice-actions').boundingBox();
      expect(state.x + state.width, `Voice controls at ${width}px`).toBeLessThanOrEqual(controls.x);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    }
    await page.setViewportSize({ width: 1536, height: 728 });
    await stop.click();
    await expect(page.locator('.pos-command-feedback')).toContainText('सुना: बिस्रुके कि चीनी');
    await page.getByRole('button', { name: 'Dismiss voice feedback' }).click();
    await expect(page.locator('.pos-command-feedback')).toHaveCount(0);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) if (previous[name] === undefined) delete process.env[name];
    else process.env[name] = previous[name];
  }
});
