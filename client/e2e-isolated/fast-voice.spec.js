import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

test('five loose additions and natural Hindi/Hinglish removals survive unavailable AI', async ({ storefront, page }) => {
  test.setTimeout(90000);
  const env = { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'browser', VOICE_FAST_BROWSER: 'true',
    RETAIL_INTENT_PROVIDER: 'openrouter', RETAIL_INTENT_LLM_ENABLED: 'true', RETAIL_INTENT_MODEL: 'stub:free',
    OPENROUTER_API_KEY: 'stub', VOICE_OPENROUTER_REALTIME_ENABLED: 'false' };
  const saved = { ...process.env };
  const original = globalThis.fetch;
  const attempts = [];
  globalThis.fetch = (url, options) => {
    if (!String(url).includes('openrouter.ai')) return original(url, options);
    if (!String(url).endsWith('/models')) attempts.push('inference');
    return Promise.resolve({ ok: true, json: async () => ({ data: [{ id: 'stub:free',
      pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools', 'tool_choice'] }] }) });
  };
  Object.assign(process.env, env);
  try {
    const login = { email: 'counter@example.com', password: 'TestVoice123!' };
    const { store } = await storefront.seedStore('fast-voice', login);
    for (const [name, alias, retailPrice] of [['Jeera', 'जीरा', 400], ['Haldi', 'हल्दी', 240],
      ['Sugar', 'चीनी', 45], ['Besan', 'बेसन', 90], ['Rice', 'चावल', 60],
      ['Atta', 'आटा', 35], ['Coriander', 'धनिया', 200], ['Chilli', 'मिर्च', 300]]) {
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [{
          name: 'Loose', unit: 'gram', retailPrice, stock: 100000000,
        measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
          rate: { basisQuantityBase: 1000000, retailMinor: retailPrice * 100 } },
      }] });
    }
    for (const [name, alias, retailPrice] of [['Milk', 'दूध', 30], ['Biscuit', 'बिस्कुट', 10], ['Rusk', 'रस्क', 15]])
      await storefront.Product.create({ tenantId: store._id, name, aliases: [alias],
        variants: [{ name: '1 piece', unit: 'piece', retailPrice, stock: 100 }] });
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        start() { window.mic = this; this.onstart(); }
        abort() { window.mic = null; }
      };
    });
    expect((await page.request.post(storefront.apiOrigin + '/api/v1/auth/login', { data: login })).status()).toBe(200);
    await page.goto(storefront.origin + '/store/pos?live=1');
    await page.getByLabel(/Allow Live Hindi/).click({ timeout: 12000 });
    await page.locator('.pos-voice-toggle').click();
    for (const [text, total, count] of [['10 का जीरा 20 की हल्दी 20 की चीनी 20 का बेसन 20 का चावल', 9000, 5],
      ['रिमूव हल्दी फ्रॉम थे बिल', 7000, 4], ['बिल से जीरा निकाल दो', 6000, 3],
      ['आरएस 10 का आता 10 रुपए की धनिया आईएस 10 की मिर्च', 9000, 6],
      ['केशव के नाम पर पांच का जीरा 10 की हल्दी 20 की चीनी 10 का बेसन 10 का चावल 10 का आता 10 का धनिया', 7500, 7],
      ['पांच का धनिया 10 का जीरा 10 की हल्दी एक दूध एक बिस्किट 10 का आता', 15000, 9],
      ['चीनी निकाल दो दिल में से', 13000, 8],
      ['Remove the जरा थे बिल', 11500, 7],
      ['20 की चीनी', 13500, 8],
      ['रिमूव थे चीनी फ्रॉम थे बिल', 11500, 7],
      ['अजय के नाम पर पांच का जरा पांच की हल्दी 5 की चीनी 5 का बेसन 5 का चावल 5 का आता 5 की धनिया 5 की मिर्च', 4000, 8]]) {
      await expect(page.locator('.pos-voice-state')).toHaveText('listening');
      const start = Date.now();
      await page.evaluate(transcript => {
        const mic = window.mic;
        mic.onresult({ results: [Object.assign([{ transcript }], { isFinal: true })], resultIndex: 0 });
        mic.onend();
      }, text);
      await expect(page.locator('#pos-bill h2')).toContainText('(' + count + ')');
      console.log('final to rendered count', count, Date.now() - start);
      if (text.includes('जरा')) await expect(page.locator('.pos-command-feedback')).toContainText('समझा जीरा');
      if (text.includes('दिल') || text.includes('थे चीनी'))
        await expect(page.locator('.pos-command-feedback')).toContainText('समझा चीनी');
      const bill = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
      expect(bill.totals.grandTotalMinor).toBe(total);
      expect(bill.reservedLines).toHaveLength(count);
      if (count >= 7) expect(bill.displayName).toBe(text.startsWith('अजय') ? 'अजय' : 'केशव');
      if (total === 11500) expect(bill.lines.map(l => l.view.name)).not.toContain('Jeera');
      if (total === 13000 || total === 11500) expect(bill.lines.map(l => l.view.name)).not.toContain('Sugar');
      if (total === 4000) expect(bill.lines.find(l => l.view.name === 'Jeera').amountMinor).toBe(500);
      if (count === 3) expect(bill.lines.map(l => l.view.name)).toEqual(['Sugar', 'Besan', 'Rice']);
    }
    const say = async transcript => {
      await expect(page.locator('.pos-voice-state')).toHaveText('listening');
      const start = Date.now();
      await page.evaluate(text => {
        const mic = window.mic;
        mic.onresult({ results: [Object.assign([{ transcript: text }], { isFinal: true })], resultIndex: 0 });
        mic.onend();
      }, transcript);
      await expect(page.locator('.pos-command-feedback')).toContainText(transcript);
      await expect(page.locator('.pos-voice-state')).toHaveText('listening');
      console.log('order feedback ms', transcript, Date.now() - start);
      return storefront.CounterBill.findOne({ tenantId: store._id, active: true });
    };
    const pending = await say('रामखेलावन के नाम पर पांच का जरा पांच की हल्दी 5 की चीनी पांच');
    expect(pending.displayName).toBe('अजय');
    expect(pending.totals.grandTotalMinor).toBe(4000);
    await expect(page.locator('.pos-command-feedback')).toContainText('आखिरी ₹5');
    const named = await say('का आता');
    expect(named.displayName).toBe('रामखेलावन');
    expect(named.totals.grandTotalMinor).toBe(2000);
    expect(named.reservedLines).toHaveLength(4);
    expect((await say('आता हटा दो')).totals.grandTotalMinor).toBe(1500);
    const withRusk = await say('रिस्क एक पीस');
    expect(withRusk.totals.grandTotalMinor).toBe(3000);
    expect(withRusk.lines.find(l => l.view.name === 'Rusk').qty).toBe(1);
    expect((await say('बिल से रिस्क निकाल दो')).totals.grandTotalMinor).toBe(1500);
    expect((await storefront.Product.findOne({ tenantId: store._id, name: 'Rusk' })).variants[0].stock).toBe(100);
    expect(attempts).toEqual([]);
  } finally {
    globalThis.fetch = original;
    for (const key of Object.keys(env)) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
});
