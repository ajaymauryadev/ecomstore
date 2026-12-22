import process from 'node:process';
import { expect } from '@playwright/test';
import { realtimeTest as test } from './storefront-fixture.js';

const modes = ['audio', 'live', 'staff-live', 'context', 'staff-context', 'catalog', 'staff-catalog', 'named', 'staff-named',
  'compound', 'staff-compound', 'hindi', 'staff-hindi', 'planner', 'staff-planner', 'repair', 'staff-repair',
  'router', 'staff-router'];
for (const mode of modes) test(`speech timing and stock integrity - ${mode}`, async ({ page, storefront }) => {
  const live = mode !== 'audio';
  const staff = mode.startsWith('staff-');
  const contextual = mode.endsWith('context');
  const planner = mode.endsWith('planner');
  const compound = mode.endsWith('compound');
  const hindi = mode.endsWith('hindi');
  const repair = mode.endsWith('repair');
  const router = mode.endsWith('router');
  const settings = { VOICE_ENABLED: 'true', VOICE_BROWSER_STREAMING: 'true', VOICE_STT_PROVIDER: 'groq',
    VOICE_STT_MODEL: 'whisper-large-v3', VOICE_GROQ_FREE_VERIFIED: 'true', VOICE_GROQ_DAILY_REQUESTS: '100',
    VOICE_GROQ_MINUTE_REQUESTS: '8', GROQ_API_KEY: 'fixture', RETAIL_INTENT_LLM_ENABLED: 'false', ELEVENLABS_API_KEY: '' };
  if (contextual || planner) Object.assign(settings, { RETAIL_INTENT_LLM_ENABLED: 'true', RETAIL_INTENT_PROVIDER: 'groq',
    RETAIL_INTENT_MODEL: 'openai/gpt-oss-20b', RETAIL_INTENT_GROQ_FREE_VERIFIED: 'true' });
  if (router) Object.assign(settings, { VOICE_STT_PROVIDER: 'browser', GROQ_API_KEY: '', VOICE_GROQ_DAILY_REQUESTS: '0',
    OPENROUTER_API_KEY: 'router-fixture', RETAIL_INTENT_PROVIDER: 'openrouter',
    RETAIL_INTENT_MODEL: 'scaledown/toolcall-fast:free', RETAIL_INTENT_LLM_ENABLED: 'true' });
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  const original = globalThis.fetch;
  const phrases = ['1 Pickup Test Rice', 'Pickup Test Rice hatao'];
  let calls = 0;
  const prompts = [];
  Object.assign(process.env, settings);
  globalThis.fetch = async (url, options) => {
    if (router && String(url).startsWith('https://openrouter.ai/api/v1/')) {
      expect(options.headers.Authorization).toBe('Bearer router-fixture');
      if (url.endsWith('/models')) return { ok: true, json: async () => ({ data: [{ id: settings.RETAIL_INTENT_MODEL,
        pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools', 'tool_choice'] }] }) };
      const payload = JSON.parse(options.body);
      expect(payload.tool_choice).toBe('required');
      const input = JSON.parse(payload.messages[1].content);
      if (input.text?.includes('जितना')) {
        const fields = payload.tools[0].function.parameters.properties;
        expect(fields.op.enum).toEqual(['repeat', 'unknown']);
        expect(fields.row.enum).toEqual([input.bill.focus, 0]);
      }
      prompts.push(input);
      const decision = input.destination && payload.tools[0].function.parameters.required.length === 1
        ? { op: 'finish' } : input.names ? { matches: [{ heard: 'शक्कर', english: 'Sugar', hindi: 'चीनी', alternative: '' }] } :
        input.text.includes('chini') ? { op: 'add', product: 'chini', row: 0 } :
          { op: 'repeat', row: input.bill.focus, product: '' };
      return { ok: true, json: async () => ({ choices: [{ message: { tool_calls: [{ type: 'function',
        function: { name: 'retail_intent', arguments: JSON.stringify(decision) } }] } }] }) };
    }
    if ((contextual || planner) && String(url).endsWith('/models')) return { ok: true, json: async () => ({ data: [
      { id: settings.RETAIL_INTENT_MODEL }, { id: 'openai/gpt-oss-120b' }] }) };
    if ((contextual || planner) && String(url).endsWith('/chat/completions')) {
      const request = JSON.parse(JSON.parse(options.body).messages[1].content);
      prompts.push(request);
      if (planner) {
        const [op, product = '', row = 0] = [
          ['add', 'जरा'], ['repeat', '', 1], ['move', '', 1], ['remove', 'जरा', 1],
          ['keep_only', 'चीनी', 1], ['finish'], ['finish'],
        ][prompts.length - 1];
        return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ op, product, row }) } }] }) };
      }
      const decision = prompts.length === 1 ? { kind: 'increase', row: request.bill.focus } :
        prompts.length === 2 ? { kind: 'set_quantity', row: request.bill.prior } : { kind: 'remove_item', row: 2 };
      return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(decision) } }] }) };
    }
    if (!String(url).includes('/audio/transcriptions')) return original(url, options);
    const text = phrases[calls++ % 2];
    return { ok: true, json: async () => ({ text }) };
  };
  try {
    const email = `stream-${mode}@example.com`, password = 'VoiceStream123!';
    const { store, product } = await storefront.seedStore(`stream-${mode}`, { email, password });
    const besan = mode.endsWith('named') && await storefront.Product.create({ tenantId: store._id,
      name: 'Besan', aliases: ['बेसन'], variants: [{ name: 'Loose', unit: 'gram', retailPrice: 90, stock: 10000000,
        measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
          rate: { basisQuantityBase: 1000000, retailMinor: 9000 } } }] });
    const catalog = mode.endsWith('catalog');
    if (catalog || hindi || planner || repair || router) {
      for (const [name, alias, retailPrice] of [['Jeera', 'जीरा', 400], ['Haldi', 'हल्दी', 240],
        ['Sugar', 'चीनी', 45], ['Besan', 'बेसन', 90]]) {
        await storefront.Product.create({ tenantId: store._id, name, aliases: [alias], variants: [{
          name: 'Loose', unit: 'gram', retailPrice, stock: router && name === 'Sugar' ? 2000000 : 1000000,
          measurement: { version: 1, dimension: 'mass', baseUnit: 'mg', incrementBase: 1000,
            rate: { basisQuantityBase: 1000000, retailMinor: retailPrice * 100 } },
        }] });
      }
    }
    if (hindi || repair || router) await storefront.Product.create({ tenantId: store._id, name: router ? 'Nonstic Pan' : 'Non-Stick Pan',
      variants: [{ name: 'Regular', unit: 'piece', retailPrice: 350, purchasePrice: 250, stock: 10 }] });
    const soap = (contextual || compound) && await storefront.Product.create({ tenantId: store._id, name: 'Soap',
      variants: [{ name: 'Bar', unit: 'piece', retailPrice: 15, purchasePrice: 10, stock: 20 }] });
    if (staff) await storefront.User.create({ name: 'Stream Staff', email: 'staff-' + email,
      password, role: 'staff', tenantId: store._id });
    await page.setViewportSize({ width: staff ? 390 : 1440, height: 850 });
    await page.addInitScript(() => {
      window.SpeechRecognition = class {
        start() { window.recognizer = this; this.onstart?.(); }
        abort() { window.recognizer = null; }
      };
      window.say = (text, isFinal, alternatives = []) => {
        const recognizer = window.recognizer;
        const result = Object.assign([text, ...alternatives].map(transcript => ({ transcript })), { isFinal });
        recognizer.onresult({ results: [result], resultIndex: 0 });
        if (isFinal) recognizer.onend?.();
      };
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
        getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: null });
      window.vad = { MicVAD: { new: async (options) => {
        window.clip = () => options.onSpeechEnd(new Float32Array(16000).fill(0.1));
        return { start() {}, pause() {}, destroy() {} };
      } } };
    });
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, {
      data: { email: staff ? 'staff-' + email : email, password } })).status()).toBe(200);
    await page.goto(`${storefront.origin}/${staff ? 'staff' : 'store'}/pos?live=1`);
    const voiceButton = page.getByRole('button', { name: /^(Start|Stop|Reset) voice billing$/ });
    if (router) {
      if (staff) await expect(page.locator('.pos-voice-toggle')).toBeHidden();
      await expect(voiceButton).toBeDisabled();
      await page.getByLabel(/Allow Live Hindi/).click();
      await expect(voiceButton).toBeEnabled();
      if (staff) {
        await expect(page.locator('.pos-voice-bar')).toBeHidden();
        await expect(page.locator('.pos-live-mobile-bar').getByRole('button', { name: 'Start voice billing' })).toBeVisible();
      }
    } else {
      await page.getByLabel('Allow speech processing for this sale.').click();
      if (live) await page.getByLabel(/Live Hindi/).check();
    }
    await voiceButton.click();
    const state = page.locator('.pos-voice-state');
    await expect(state).toHaveText('listening');
    if (planner || router) {
      const say = async text => {
        await page.evaluate(phrase => window.say(phrase, true), text);
        await expect(page.locator('.pos-command-feedback')).toContainText(text);
        await expect(state).toHaveText('listening');
        return storefront.CounterBill.findOne({ tenantId: store._id, active: true });
      };
      if (router) {
        const bill = await say('दिनेश को 5 का जीरा');
        expect(bill.displayName).toBe('दिनेश');
        expect((await say('bhaiya isme bees ki chini bhi daal dena')).lines[1].amountMinor).toBe(2000);
        expect((await say('जितना पहले दिया था उतना और')).lines[1].amountMinor).toBe(4000);
        expect((await say('5 की शक्कर')).lines[1].amountMinor).toBe(4500);
        const last = await say('10 की शक्कर');
        expect(last.lines[1].amountMinor).toBe(5500);
        expect(last.lines[0].amountMinor).toBe(500);
        expect((await say('50 की शक्कर')).version).toBe(last.version);
        await expect(page.locator('.pos-command-feedback')).toContainText('Insufficient available stock');
        const stored = await storefront.Product.findById(last.lines[1].productId);
        expect(stored.variants[0].stock).toBe(778000); // ₹55 at ₹45/kg reserves 1,222 g.
        expect((await say('इस बिल में कैश मिला')).version).toBe(last.version);
        expect(prompts).toHaveLength(3);
        expect(prompts[1].bill.history.at(-1).value).toBe(20);
        expect(JSON.stringify(prompts)).not.toContain('दिनेश');
        const pan = await say('एक नॉन स्टिक पैन');
        expect(pan.lines.find(line => line.view.name === 'Nonstic Pan').qty).toBe(1);
        const besan = await say('20 का बेसन ऐड कर दो');
        expect(besan.lines.find(line => line.view.name === 'Besan').amountMinor).toBe(2000);
        expect(prompts).toHaveLength(3);
        await say('bhaiya isme paanch ki chini bhi daal dena');
        const extra = await say('bhaiya isme das ki haldi bhi daal dena');
        expect(extra.lines.find(line => line.view.name === 'Haldi').amountMinor).toBe(1000);
        expect(extra.lines.find(line => line.view.name === 'Sugar').amountMinor).toBe(6000);
        expect(prompts).toHaveLength(4);
        expect(calls).toBe(0);
        const layout = await page.locator('.pos-live').evaluate(root => {
          const filters = root.querySelector('.pos-live-filters');
          const panels = [...root.querySelectorAll('.pos-content, .pos-catalog-grid, .pos-cart-list, .pos-summary, .pos-bill-queue-list, .pos-live-filters')];
          return {
            nested: panels.filter(panel => panel.clientWidth && panel.clientHeight &&
              (panel.scrollWidth > panel.clientWidth + 1 || panel.scrollHeight > panel.clientHeight + 1)).map(panel => panel.className),
            filters: filters.querySelectorAll('button').length,
            accent: getComputedStyle(filters.querySelector('[aria-pressed=true]')).backgroundColor,
          };
        });
        expect(layout).toEqual({ nested: [], filters: 4, accent: 'rgb(23, 76, 208)' });
        await page.evaluate(text => window.say(text, true), staff ? 'abhi wale bill ki billing kardo' : 'अभी वाले बिल की बिलिंग कर दो');
        await expect(page.getByRole('dialog', { name: 'Bill Generated' })).toBeVisible();
        const orders = await storefront.Order.find({ tenantId: store._id });
        expect(orders).toHaveLength(1);
        expect(orders[0].paymentStatus).toBe('pending');
        expect(prompts).toHaveLength(5);
        expect(prompts[4].destination.type).toBe('current');
        return;
      }
      const first = await say('दिनेश के नाम पर पांच का जरा');
      expect(first.displayName).toBe('दिनेश');
      expect(first.lines[0].amountMinor).toBe(500);
      expect((await say('जितना पहले दिया था उतना और')).lines[0].amountMinor).toBe(1000);
      const corrected = await say('अरे ये अमन का था');
      expect(corrected.displayName).toBe('अमन');
      expect(corrected.lines[0].amountMinor).toBe(500);
      expect((await storefront.CounterBill.findById(first._id)).lines[0].amountMinor).toBe(500);
      expect((await say('पांच का जरा हटा दो उसमें से')).lines).toHaveLength(0);
      const items = await say('20 की चीनी 10 की हल्दी 10 का बेसन');
      expect(items.lines).toHaveLength(3);
      const retained = await say('चीनी रहने दो, बाकी हटा दो');
      expect(retained.lines.map(line => line.view.name)).toEqual(['Sugar']);
      expect((await say('इस बिल में कैश मिला')).version).toBe(retained.version);
      expect((await say('दिनेश का बिल क्लियर कर दो')).displayName).toBe('अमन');
      expect((await storefront.CounterBill.findById(first._id)).status).toBe('finalized');
      const receipt = page.getByRole('dialog', { name: 'Bill Generated' });
      await receipt.getByRole('button', { name: 'Close dialog' }).click();
      await say('इस बिल को क्लियर कर दो');
      await receipt.getByRole('button', { name: 'Close dialog' }).click();
      const orders = await storefront.Order.find({ tenantId: store._id });
      expect(orders.map(order => order.settlement.pending).sort((a, b) => a - b)).toEqual([5, 20]);
      for (const [name, stock] of Object.entries({ Jeera: 987000, Sugar: 556000, Haldi: 1000000, Besan: 1000000 })) {
        const stored = await storefront.Product.findOne({ tenantId: store._id, name });
        expect(stored.variants[0].stock).toBe(stock);
      }
      expect(prompts).toHaveLength(7);
      expect(JSON.stringify(prompts)).not.toMatch(/दिनेश|अमन/);
      expect(prompts[2].bill.history.map(turn => turn.value)).toEqual([5, 10]);
      await voiceButton.click();
      return;
    }
    if (hindi || repair) {
      const say = async (phrase, alternatives) => {
        await page.evaluate(([text, labels]) => window.say(text, true, labels), [phrase, alternatives]);
        await expect(page.locator('.pos-command-feedback')).toContainText(phrase);
        await expect(state).toHaveText('listening');
        return storefront.CounterBill.findOne({ tenantId: store._id, active: true });
      };
      if (repair) {
        const first = await say('दिनेश को 20 का जी रह', ['दिनेश को 20 का जीरा']);
        expect(first.displayName).toBe('दिनेश');
        expect(first.lines[0].view).toMatchObject({ name: 'Jeera', lineMinor: 2000 });
        await expect(page.locator('.pos-command-feedback')).toContainText('समझा Jeera');
        const second = await say('1 non tick pen', ['1 non stick pan']);
        expect(second.lines.find(line => line.view.name === 'Non-Stick Pan').qty).toBe(1);
        expect((await say('10 की हॉल डी', ['20 की हल्दी'])).version).toBe(second.version);
        expect(await storefront.CounterBill.countDocuments({ tenantId: store._id })).toBe(1);
        for (const [name, stock] of [['Jeera', 950000], ['Non-Stick Pan', 9], ['Haldi', 1000000]]) {
          const product = await storefront.Product.findOne({ tenantId: store._id, name });
          expect(product.variants[0].stock).toBe(stock);
        }
        expect(calls).toBe(0);
        await voiceButton.click();
        return;
      }
      expect((await say('jira'))?.lines.length || 0).toBe(0);
      const first = await say('10 का');
      expect(first.lines[0].view).toMatchObject({ name: 'Jeera', lineMinor: 1000 });
      expect((await say('sakkar')).version).toBe(first.version);
      const second = await say('20 रुपये');
      expect(second.lines.find(line => line.view.name === 'Sugar').view.lineMinor).toBe(2000);
      expect((await say('नॉन स्टिक पैन')).version).toBe(second.version);
      const third = await say('एक पीस');
      expect(third.lines.find(line => line.view.name === 'Non-Stick Pan').qty).toBe(1);
      expect((await say('unclear', ['चीनी'])).version).toBe(third.version);
      const last = await say('5 की');
      expect(last.lines.find(line => line.view.name === 'Sugar').view.lineMinor).toBe(2500);
      expect(last.lines.length).toBe(3);
      const expectedStock = { Jeera: 975000, Sugar: 444000, 'Non-Stick Pan': 9 };
      for (const line of last.lines) {
        const stored = await storefront.Product.findById(line.productId);
        expect(stored.variants[0].stock).toBe(expectedStock[line.view.name]);
      }
      expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
      expect(calls).toBe(0);
      await voiceButton.click();
      return;
    }
    if (compound) {
      const say = async (text, riceQty, soapQty) => {
        await page.evaluate(phrase => window.say(phrase, true), text);
        await expect(page.locator('.pos-command-feedback')).toContainText(text);
        await expect(state).toHaveText('listening');
        const bill = await storefront.CounterBill.findOne({ tenantId: store._id, active: true });
        expect(bill.lines.find(line => line.view.name === 'Pickup Test Rice')?.qty || 0).toBe(riceQty);
        expect(bill.lines.find(line => line.view.name === 'Soap')?.qty || 0).toBe(soapQty);
        expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(100 - riceQty);
        expect((await storefront.Product.findById(soap._id)).variants[0].stock).toBe(20 - soapQty);
        expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
        return bill.version;
      };
      const first = await say('1 Pickup Test Rice', 1, 0);
      expect(await say('Pickup Test Rice हटाओ और 2 Soap', 0, 2)).toBe(first + 1);
      expect(await say('Soap 4 कर दो और 3 Pickup Test Rice', 3, 4)).toBe(first + 2);
      expect(await say('Pickup Test Rice हटाओ और 30 Soap', 3, 4)).toBe(first + 2);
      expect(await say('Soap हटाओ और 2 अज्ञातसामान', 3, 4)).toBe(first + 2);
      expect(await say('Soap हटाओ और 20 cash mile', 3, 4)).toBe(first + 2);
      expect(await say('undo', 0, 2)).toBe(first + 3);
      expect(calls).toBe(0);
      await voiceButton.click();
      return;
    }
    if (besan) {
      const say = async phrase => {
        await page.evaluate(text => window.say(text, true), phrase);
        await expect(page.locator('.pos-command-feedback')).toContainText(phrase);
        await expect(state).toHaveText('listening');
        return storefront.CounterBill.findOne({ tenantId: store._id, active: true });
      };
      const quick = await say('1 Pickup Test Rice');
      const ram = await say('राम को 4 किलो बेसन');
      expect(ram.displayName).toBe('राम');
      await expect(page.locator('.pos-active-customer')).toContainText('राम');
      expect(ram.lines).toHaveLength(1);
      expect(ram.lines[0]).toMatchObject({ quantityBase: 4000000, view: { name: 'Besan', lineMinor: 36000 } });
      const held = await storefront.CounterBill.findById(quick._id);
      expect(held.status).toBe('held');
      expect(held.lines).toHaveLength(1);
      expect(held.lines[0].qty).toBe(1);
      const other = await say('सीमा देवी के लिए 1 किलो बेसन');
      expect(other.displayName).toBe('सीमा देवी');
      const failed = await say('धीरज को 20 किलो बेसन');
      expect(String(failed._id)).toBe(String(other._id));
      expect(failed.version).toBe(other.version);
      await expect(page.locator('.pos-active-customer')).toContainText('सीमा देवी');
      const resumed = await say('Ram ko 500 gram besan');
      expect(String(resumed._id)).toBe(String(ram._id));
      expect(resumed.lines[0].quantityBase).toBe(4500000);
      await expect(page.locator('.pos-active-customer')).toContainText('राम');
      expect(await storefront.CounterBill.countDocuments({ tenantId: store._id })).toBe(3);
      expect((await storefront.Product.findById(besan._id)).variants[0].stock).toBe(4500000);
      expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(99);
      expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
      expect(calls).toBe(0);
      await voiceButton.click();
      return;
    }
    if (catalog) {
      const say = async (phrase) => {
        await page.evaluate((text) => window.say(text, true), phrase);
        await expect(page.locator('.pos-command-feedback')).toContainText(phrase);
        await expect(state).toHaveText('listening');
        return storefront.CounterBill.findOne({ tenantId: store._id, active: true });
      };
      const amounts = bill => Object.fromEntries(bill.lines.map(line => [line.view.name, line.view.lineMinor]));
      const first = await say('5 का बेसन और 10 का जीरा');
      expect(amounts(first)).toEqual({ Besan: 500, Jeera: 1000 });
      const updated = await say('20 का जीरा 10 की हल्दी 20 की चीनी 20 का बेसन');
      expect(amounts(updated)).toEqual({ Besan: 2500, Jeera: 3000, Sugar: 2000, Haldi: 1000 });
      expect(updated.version).toBe(first.version + 1);
      const unchanged = await say('10 का जीरा 20 का अनजानसामान');
      expect(unchanged.version).toBe(updated.version);
      const reservedMg = { Besan: 278000, Jeera: 75000, Sugar: 444000, Haldi: 42000 };
      for (const line of updated.lines) {
        const stored = await storefront.Product.findById(line.productId);
        expect(stored.variants[0].stock).toBe(1000000 - reservedMg[line.view.name]);
      }
      expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
      expect(calls).toBe(0);
      await voiceButton.click();
      return;
    }
    if (contextual) {
      const say = async (phrase, riceQty, soapQty) => {
        await page.evaluate((text) => window.say(text, true), phrase);
        await expect(page.locator('.pos-command-feedback')).toContainText(phrase);
        await expect(state).toHaveText('listening');
        expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(100 - riceQty);
        expect((await storefront.Product.findById(soap._id)).variants[0].stock).toBe(20 - soapQty);
        expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
      };
      await say('1 Pickup Test Rice', 1, 0);
      expect((await storefront.CounterBill.findOne({ tenantId: store._id, active: true })).version).toBe(2);
      await say('2 Soap', 1, 2);
      await say('one more of that', 1, 3);
      await say('पिछले वाले को चार कर दो', 4, 3);
      await say('उसे मत हटाना', 4, 3);
      await say('इसे हटा दो', 4, 3);
      expect(prompts).toHaveLength(3);
      expect(prompts[0].bill).toMatchObject({ focus: 2, prior: 1, count: 2 });
      expect(prompts[1].bill.history.map(({ value }) => value)).toEqual([1, 2, 3]);
      expect(prompts[2].bill.focus).toBe(1);
      expect(JSON.stringify(prompts)).not.toContain(String(store._id));
      expect(calls).toBe(0);
      await voiceButton.click();
      return;
    }
    const samples = [];
    for (let i = 0; i < 6; i++) {
      const phrase = phrases[i % 2];
      const preview = 'बिल पूरा कर दो';
      if (live) {
        await page.evaluate((text) => window.say(text, false), preview);
        await expect(page.locator('.pos-voice-message')).toBeVisible();
        await expect(page.locator('.pos-voice-message')).toContainText(preview);
        expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
      }
      const elapsed = await page.evaluate(({ text, streaming }) => new Promise((resolve) => {
        const start = performance.now();
        const observer = new MutationObserver(() => {
          if (document.querySelector('.pos-command-feedback')?.textContent.includes(text)) {
            observer.disconnect();
            resolve(performance.now() - start);
          }
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        if (streaming) window.say(text, true);
        else window.clip();
      }), { text: phrase, streaming: live });
      samples.push(elapsed);
      await expect(state).toHaveText('listening');
      expect((await storefront.Product.findById(product._id)).variants[0].stock).toBe(99 + i % 2);
      expect((await storefront.CounterBill.findOne({ tenantId: store._id, active: true })).lines.length).toBe(1 - i % 2);
    }
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
    expect(calls).toBe(live ? 0 : 6);
    console.log('voice-ms', JSON.stringify({ mode, samples, calls }));
    await voiceButton.click();
  } finally {
    globalThis.fetch = original;
    for (const [key, value] of Object.entries(previous)) if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
