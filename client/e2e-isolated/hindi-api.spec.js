import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test('paid Hindi uses WAV, Groq-only routing, verified bill changes and Hindi TTS', async ({ page, storefront }) => {
  const settings = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'openrouter_groq', VOICE_PAID_HINDI: 'true',
    OPENROUTER_API_KEY: 'fixture-key', VOICE_OPENROUTER_REALTIME_ENABLED: 'false', RETAIL_INTENT_LLM_ENABLED: 'true',
    RETAIL_INTENT_MODEL: 'fixture', RETAIL_INTENT_PROVIDER: 'openrouter', VOICE_PAID_TEXT: 'openai/gpt-oss-20b' };
  const before = { ...process.env };
  const original = globalThis.fetch;
  const clips = ['रघु के नाम पर', 'रस्क एक पीस', 'रस्क भी हटा दो'];
  let calls = 0;
  const otherRequests = [];
  Object.assign(process.env, settings);
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://openrouter.ai/')) return original(url, options);
    if (!String(url).endsWith('/audio/transcriptions')) {
      otherRequests.push(url);
      expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
      const payload = JSON.parse(options.body);
      expect(payload.provider.only).toEqual(['groq']);
      expect(payload.messages[1].content).toContain('अजय के लिए');
      return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: {
        content: JSON.stringify({ t: 'अजय', ok: true, items: [
          { p: 'जीरा', n: 'पाँच', k: 'a' }, { p: 'हल्दी', n: 'दस', k: 'a' },
        ] }),
      } }] }) };
    }
    expect(url).toBe('https://openrouter.ai/api/v1/audio/transcriptions');
    expect(options.headers.Authorization).toBe('Bearer fixture-key');
    const payload = JSON.parse(options.body);
    expect(payload.provider).toEqual({ only: ['groq'], allow_fallbacks: false });
    expect(payload.language).toBe('hi');
    expect(payload.prompt).toContain('Rusk');
    expect(payload.prompt).toContain('रस्क');
    expect(payload.prompt).not.toContain('बिल बना दो');
    expect(payload.prompt).not.toContain('पैसे मिले');
    expect(payload.prompt).not.toContain('रुपये, किलो, ग्राम, पीस');
    expect(Buffer.from(payload.input_audio.data, 'base64').toString('ascii', 0, 4)).toBe('RIFF');
    return { ok: true, json: async () => ({ text: clips[calls++] }) };
  };
  try {
    const login = { email: 'operator@example.com', password: 'TestVoice123!' };
    const { store } = await storefront.seedStore('hindi-api', login);
    const product = await storefront.Product.create({ tenantId: store._id, name: 'Rusk', aliases: ['रस्क'],
      variants: [{ name: '1 piece', unit: 'piece', retailPrice: 15, stock: 100 }] });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
      window.replies = [];
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
        speak: speech => { window.replies.push([speech.lang, speech.text]); speech.onend(); }, cancel() {} } });
      window.vad = { MicVAD: { new: async options => {
        window.clip = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: login })).status()).toBe(200);
    await page.goto(storefront.origin + '/store/pos');
    await page.setViewportSize({ width: 360, height: 800 });
    const phoneMic = page.getByRole('button', { name: 'Start voice billing', exact: true });
    await expect(phoneMic).toBeVisible();
    await page.getByLabel(/Paid Hindi/).click();
    await expect(phoneMic).toBeEnabled();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('.pos-voice-toggle')).toBeEnabled();
    await page.locator('.pos-voice-toggle').click();
    for (const [i, text] of clips.entries()) {
      await expect(page.locator('.pos-voice-state')).toHaveText('listening');
      await page.evaluate(() => window.clip());
      await expect(page.locator('.pos-command-feedback')).toContainText(text);
      await expect(page.locator('.pos-voice-state')).toHaveText('listening');
      expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(i === 1 ? 99 : 100);
      if (i > 0) {
        const bill = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
        expect(bill.displayName).toBe('रघु');
        expect(bill.totals.grandTotalMinor).toBe(i === 1 ? 1500 : 0);
      }
    }
    expect(calls).toBe(3);
    expect((await page.evaluate(() => window.replies)).map(([lang]) => lang)).toEqual(['hi-IN', 'hi-IN', 'hi-IN']);
    await page.locator('.pos-bills-open').click();
    await page.getByRole('button', { name: 'Cancel draft', exact: true }).click();
    const start = Date.now();
    await page.getByRole('dialog', { name: 'Cancel draft?' }).getByRole('button', { name: 'Cancel draft' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    console.log('draft closed', Date.now() - start, await page.locator('#root').evaluate(el => el.inert));
    await expect(page.locator('#root')).toHaveJSProperty('inert', false);
    await page.locator('.pos-bills-open').click();
    await expect(page.getByRole('dialog', { name: 'Customer bills & pending payments' })).toBeVisible();
    await page.keyboard.press('Escape');
    const say = async text => {
      clips.push(text);
      await expect(page.locator('.pos-voice-state')).toHaveText('listening');
      await page.evaluate(() => window.clip());
      await expect(page.locator('.pos-command-feedback')).toContainText(text);
      await expect(page.locator('.pos-voice-state')).toHaveText('listening');
    };
    for (const [i, method] of ['cash', 'upi'].entries()) {
      await say(i ? 'दो पीस रस्क' : 'एक पीस रस्क');
      await say(i ? 'बिल क्लियर कर दो' : 'बिल बना दो');
      await expect(page.locator('.pos-command-feedback')).toContainText(i ? '₹30' : '₹15');
      await expect(page.locator('.pos-command-feedback')).toContainText('कैश या ऑनलाइन?');
      expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(i);
      const download = page.waitForEvent('download', { timeout: 10000 });
      await say(i ? 'ऑनलाइन' : 'केश');
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/\.pdf$/i);
      expect(await file.failure()).toBeNull();
      const receipt = page.getByRole('dialog', { name: 'Bill Generated' });
      await expect(receipt).toBeVisible();
      const orders = await storefront.Order.find({ tenantId: store._id }).sort({ createdAt: 1 });
      expect(orders).toHaveLength(i + 1);
      expect(orders[i].paymentStatus).toBe('paid');
      expect(orders[i].checkoutPayments[0]).toMatchObject({ method, amount: i ? 30 : 15 });
      await receipt.getByRole('button', { name: 'New Sale', exact: true }).click();
    }
    for (const [name, alias, retailPrice] of [['Sugar', 'चीनी', 45], ['Besan', 'बेसन', 90]]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [{
        name: 'Loose', unit: 'gram', retailPrice, stock: 100000000,
        measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
          rate: { basisQuantityBase: 1000000, retailMinor: retailPrice * 100 } },
      }] });
    }
    await say('राम के नाम पे दस की चीनी, दस का बेसन');
    const named = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
    expect(named.displayName).toBe('राम');
    expect(named.lines).toHaveLength(2);
    expect(named.totals.grandTotalMinor).toBe(2000);
    const pan = await storefront.Product.create({ tenantId: store._id, name: 'Nonstic Pan',
      variants: [{ name: 'Regular', unit: 'piece', retailPrice: 765, stock: 3 }] });
    await say('एक नोन स्टिक पैन एड कर दो');
    expect((await storefront.Product.findById(pan._id)).variants[0].stock).toBe(2);
    expect((await storefront.CounterBill.findById(named._id)).totals.grandTotalMinor).toBe(78500);
    await page.setViewportSize({ width: 360, height: 800 });
    await say('बिल बना दो।');
    await expect(page.locator('.pos-command-feedback')).toContainText('₹785');
    const mobileDownload = page.waitForEvent('download', { timeout: 10000 });
    await say('कैश में पैसे मिले।');
    const pdf = await mobileDownload;
    expect(pdf.suggestedFilename()).toMatch(/\.pdf$/i);
    expect(await pdf.failure()).toBeNull();
    const paid = await storefront.Order.find({ tenantId: store._id }).sort({ createdAt: 1 });
    expect(paid).toHaveLength(3);
    expect(paid[2].paymentStatus).toBe('paid');
    expect(paid[2].checkoutPayments).toMatchObject([{ method: 'cash', amount: 785 }]);
    await page.getByRole('dialog', { name: 'Bill Generated' }).getByRole('button', { name: 'New Sale', exact: true }).click();
    for (const [name, alias, retailPrice] of [['Jeera', 'जीरा', 400], ['Haldi', 'हल्दी', 240]]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [{
        name: 'Loose', unit: 'gram', retailPrice, stock: 100000000,
        measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
          rate: { basisQuantityBase: 1000000, retailMinor: retailPrice * 100 } },
      }] });
    }
    await say('रमेश के नाम पे 5 का जीरा, 5 की हल्दी, 5 का बेसन');
    const fresh = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
    expect(fresh.displayName).toBe('रमेश');
    expect(fresh.lines.map(line => line.view.lineMinor)).toEqual([500, 500, 500]);
    expect(fresh.totals.grandTotalMinor).toBe(1500);
    expect(otherRequests).toEqual([]);
    await say('अजय के लिए जीरा पाँच रुपये का रख दो और हल्दी दस रुपये की जोड़ देना');
    const conversational = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
    expect(conversational.displayName).toBe('अजय');
    expect(conversational.lines.map(line => line.view.lineMinor)).toEqual([500, 1000]);
    expect(conversational.totals.grandTotalMinor).toBe(1500);
    expect(otherRequests).toEqual(['https://openrouter.ai/api/v1/chat/completions']);
  } finally {
    globalThis.fetch = original;
    for (const key of Object.keys(settings)) if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  }
});
