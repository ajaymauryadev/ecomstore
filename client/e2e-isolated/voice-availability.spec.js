import { expect } from '@playwright/test';
import process from 'node:process';
import { test } from './storefront-fixture.js';

test.describe.configure({ timeout: 90000 });

test('owner POS enables voice with a verified configured provider and leaves the bill untouched', async ({ page, storefront }) => {
  const names = ['VOICE_ENABLED', 'VOICE_STT_PROVIDER', 'GROQ_API_KEY', 'VOICE_GROQ_FREE_VERIFIED',
    'VOICE_GROQ_DAILY_REQUESTS', 'VOICE_GROQ_MINUTE_REQUESTS', 'VOICE_REAL_SPEECH_VALIDATED'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, { VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq', GROQ_API_KEY: 'isolated-test-key',
    VOICE_GROQ_FREE_VERIFIED: 'true', VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8',
    VOICE_REAL_SPEECH_VALIDATED: 'false' });
  try {
    const email = 'voice-ready-owner@example.com', password = 'VoiceReady123!';
    const { store } = await storefront.seedStore('voice-ready-owner', { email, password });
    expect((await page.request.post(`${storefront.apiOrigin}/api/v1/auth/login`, {
      data: { email, password },
    })).status()).toBe(200);
    await page.goto(`${storefront.origin}/store/pos?live=1`);
    await expect(page.locator('.pos-voice-state')).toHaveText('idle');
    await expect(page.getByRole('button', { name: 'Start voice billing' })).toBeDisabled();
    await page.getByLabel('Allow speech processing for this sale.').click();
    await expect(page.getByRole('button', { name: 'Start voice billing' })).toBeEnabled();
    expect(await storefront.Order.countDocuments({ tenantId: store._id })).toBe(0);
  } finally {
    for (const name of names) if (previous[name] === undefined) delete process.env[name];
    else process.env[name] = previous[name];
  }
});
