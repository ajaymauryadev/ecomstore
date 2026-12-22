import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

test('disabled speech leaves real manual and text selling available', async ({ page, storefront }) => {
  const email = 'ir07-owner@example.com', password = 'IR07Owner123!';
  const { store, product } = await storefront.seedStore('ir07-owner', { email, password });
  await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: { email, password } });
  await page.goto(`${storefront.origin}/store/pos?live=1`);
  const command = page.getByRole('form', { name: 'Text command' });
  await expect(command.getByRole('button', { name: 'Speak command' })).toBeDisabled();
  await expect(command).toContainText('Speech is unavailable');
  await command.getByRole('textbox', { name: 'Text command' }).fill('2 Pickup Test Rice');
  await command.getByRole('button', { name: 'Apply' }).click();
  await expect(command.getByRole('status')).toContainText('Quick Sale draft');
  await page.getByRole('button', { name: /Collect Payment/ }).click();
  await expect.poll(() => storefront.Order.countDocuments({ tenantId: store._id })).toBe(1);
  expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(98);
});

test('one mocked capture reaches the real bill and stock pipeline only after mic release', async ({ page, storefront }) => {
  const envNames = ['VOICE_ENABLED', 'VOICE_STT_PROVIDER', 'VOICE_GROQ_FREE_VERIFIED', 'VOICE_REAL_SPEECH_VALIDATED',
    'VOICE_GROQ_DAILY_REQUESTS', 'GROQ_API_KEY'];
  const prior = Object.fromEntries(envNames.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq',
    VOICE_GROQ_FREE_VERIFIED: 'true', VOICE_REAL_SPEECH_VALIDATED: 'true',
    VOICE_GROQ_DAILY_REQUESTS: '10', GROQ_API_KEY: 'test-only' });
  const originalFetch = globalThis.fetch;
  let providerCalls = 0;
  let transcript = '2 Pickup Test Rice';
  globalThis.fetch = (url, options) => {
    if (String(url).includes('api.groq.com/openai/v1/audio/transcriptions')) {
      providerCalls += 1;
      return Promise.resolve({ ok: true, json: async () => ({ text: transcript }) });
    }
    return originalFetch(url, options);
  };
  try {
    const email = 'ir07-voice@example.com', password = 'IR07Voice123!';
    const { store, product } = await storefront.seedStore('ir07-voice', { email, password });
    await page.addInitScript(() => {
      let stopped = false;
      const track = { stop: () => { stopped = true; } };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
        value: { getUserMedia: async () => ({ getTracks: () => [track] }) } });
      class Recorder {
        static isTypeSupported() { return true; }
        constructor() { this.state = 'inactive'; }
        start() { this.state = 'recording'; }
        stop() {
          this.state = 'inactive';
          const bytes = new Uint8Array(1204); bytes.set([0x1a, 0x45, 0xdf, 0xa3]);
          this.ondataavailable?.({ data: new Blob([bytes], { type: 'audio/webm' }) });
          this.onstop?.();
        }
      }
      window.MediaRecorder = Recorder;
      class Audio {
        createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        createAnalyser() { let calls = 0; return { fftSize: 2048, disconnect() {},
          getFloatTimeDomainData(array) { array.fill(calls++ < 5 ? 0.2 : 0); } }; }
        close() { return Promise.resolve(); }
      }
      window.AudioContext = Audio;
      const fetchOriginal = window.fetch.bind(window);
      window.fetch = (...args) => {
        if (String(args[0]?.url || args[0]).includes('/pos/voice/transcribe')) window.__voiceUploadedAfterStop = stopped;
        return fetchOriginal(...args);
      };
    });
    await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, { data: { email, password } });
    await page.goto(`${storefront.origin}/store/pos?live=1`);
    const command = page.getByRole('form', { name: 'Text command' });
    await command.getByRole('checkbox').click();
    await expect(command.getByRole('button', { name: 'Speak command' })).toBeEnabled();
    await command.getByRole('button', { name: 'Speak command' }).click();
    await expect(command.getByRole('status')).toContainText('Quick Sale draft', { timeout: 15000 });
    expect(await page.evaluate(() => window.__voiceUploadedAfterStop)).toBe(true);
    expect(providerCalls).toBe(1);
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    await page.getByRole('button', { name: /Collect Payment/ }).click();
    await expect.poll(() => storefront.Order.countDocuments({ tenantId: store._id })).toBe(1);
    expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(98);
    await page.getByRole('button', { name: 'New Sale' }).click();
    transcript = 'Ajay ko 2 Pickup Test Rice';
    await command.getByRole('button', { name: 'Speak command' }).click();
    await expect(command.getByRole('status')).toContainText('Ajay draft', { timeout: 15000 });
    const { default: CounterBill } = await import('../../server/src/models/CounterBill.js');
    await expect.poll(async () => (await CounterBill.findOne({ tenantId: store._id, displayName: 'Ajay' }))?.lines[0]?.qty).toBe(2);
    await command.getByRole('button', { name: 'Speak command' }).click();
    await expect.poll(async () => (await CounterBill.findOne({ tenantId: store._id, displayName: 'Ajay' }))?.lines[0]?.qty).toBe(4);
    expect(providerCalls).toBe(3);
    expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(98);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of envNames) if (prior[name] === undefined) delete process.env[name]; else process.env[name] = prior[name];
  }
});
