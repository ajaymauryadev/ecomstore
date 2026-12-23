import { afterEach, expect, test, vi } from 'vitest';
import { structuredResponse, withIntentBudget } from '../src/services/retailIntentProvider.js';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('a single slower paid intent decision can finish without a second model call', async () => {
  for (const [name, value] of Object.entries({ RETAIL_INTENT_LLM_ENABLED: 'true',
    RETAIL_INTENT_PROVIDER: 'openrouter', RETAIL_INTENT_MODEL: 'fixture',
    VOICE_PAID_TEXT: 'openai/gpt-oss-20b', OPENROUTER_API_KEY: 'fixture' })) vi.stubEnv(name, value);
  const send = vi.fn((_url, { signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ ok: true,
      json: async () => ({ choices: [{ message: { content: '{"kind":"other"}' } }] }) }), 3000);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  }));
  vi.stubGlobal('fetch', send);
  const decision = await withIntentBudget(() => structuredResponse({ type: 'object', additionalProperties: false,
    required: ['kind'], properties: { kind: { type: 'string', enum: ['other'] } } },
  'Classify speech without writing a bill.', { text: 'दस की मिर्च है?' }), true);
  expect(decision).toEqual({ kind: 'other' });
  expect(send).toHaveBeenCalledOnce();
});
