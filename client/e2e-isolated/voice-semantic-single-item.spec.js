import process from 'node:process';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test.describe.configure({ timeout: 120000 });

for (const role of ['owner', 'staff']) test(`${role} voice semantic request adds only a corroborated count through the bill writer`, async ({ page, storefront }) => {
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq', VOICE_STT_MODEL: 'whisper-large-v3',
    VOICE_GROQ_FREE_VERIFIED: 'true', VOICE_GROQ_DAILY_REQUESTS: '10', VOICE_GROQ_MINUTE_REQUESTS: '8',
    GROQ_API_KEY: 'fixture', RETAIL_INTENT_LLM_ENABLED: 'true', RETAIL_INTENT_PROVIDER: 'openrouter',
    RETAIL_INTENT_MODEL: 'fixture/semantic', OPENROUTER_API_KEY: 'fixture', ELEVENLABS_API_KEY: '' };
  const previous = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  const original = globalThis.fetch;
  const transcripts = ['Pickup Test Rice ke 2 packet', 'Pickup Test Rice ke do packet'];
  const numberSpans = ['9', 'do'];
  Object.assign(process.env, settings);
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('/audio/transcriptions'))
      return { ok: true, json: async () => ({ text: transcripts.shift() }) };
    if (String(url).endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: 'fixture/semantic',
      supported_parameters: ['structured_outputs', 'tools'], pricing: { prompt: '0', completion: '0' } }] }) };
    if (String(url).includes('/chat/completions')) {
      const numberSpan = numberSpans.shift();
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({
        operation: 'add', productConcept: 'Pickup Test Rice', spokenProduct: 'Pickup Test Rice',
        numberSpan, measure: 'count', unit: '', packType: 'packet', packSizeNumberSpan: '',
        packSizeUnit: '', brand: '', singularEvidence: '', missingFields: [], uncertainFields: [],
      }) } }] }) };
    }
    return original(url, options);
  };
  try {
    const email = `semantic-${role}@example.com`, password = 'VoiceSemantic123!';
    const { store, product } = await storefront.seedStore(`semantic-${role}`, { email, password });
    product.variants.push({ name: 'Packet', unit: 'packet', retailPrice: 40, stock: 20 });
    await product.save();
    const packetId = String(product.variants[1]._id);
    if (role === 'staff') await storefront.User.create({ name: 'Voice Staff', email: 'staff-' + email,
      password, role, tenantId: store._id });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: null });
      window.vad = { MicVAD: { new: async (options) => {
        window.emitSpeech = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, {
      data: { email: role === 'staff' ? 'staff-' + email : email, password } })).status()).toBe(200);
    await page.goto(`${storefront.origin}/${role === 'staff' ? 'staff' : 'store'}/pos?live=1`);
    await page.getByLabel('Allow speech processing for this sale.').click();
    await page.getByRole('button', { name: 'Start voice billing' }).click();
    await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    await page.evaluate(() => window.emitSpeech());
    await expect(page.locator('.pos-command-feedback')).toContainText('कितनी मात्रा चाहिए');
    expect(await storefront.CounterBill.countDocuments({ tenantId: store._id })).toBe(0);
    await page.evaluate(() => window.emitSpeech());
    await expect.poll(async () => (await storefront.CounterBill.findOne({ tenantId: store._id, active: true }))?.lines[0]?.qty).toBe(2);
    const bill = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
    expect(String(bill.lines[0].variantId)).toBe(packetId);
    expect(bill.totals.grandTotalMinor).toBe(8000);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    expect((await storefront.Product.findById(product._id)).variants[1].stock).toBe(18);
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
