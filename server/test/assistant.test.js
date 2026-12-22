import { afterEach, describe, expect, test } from 'vitest';
import { assistantAvailability, validateAssistantPlan } from '../src/services/assistantPlan.js';

const env = { ...process.env };
afterEach(() => { process.env = { ...env }; });

describe('IR-06 optional planning safety', () => {
  test('defaults off and paid requires independent server and store caps', () => {
    delete process.env.ASSISTANT_ENABLED;
    expect(assistantAvailability({ enabled: true }).freeReady).toBe(false);
    process.env.ASSISTANT_ENABLED = 'true';
    process.env.OPENROUTER_API_KEY = 'test-only';
    process.env.ASSISTANT_FREE_MODEL = 'candidate/free';
    process.env.ASSISTANT_FREE_DAILY_REQUESTS = '5';
    expect(assistantAvailability({ enabled: true }).freeReady).toBe(true);
    process.env.ASSISTANT_PAID_MODEL = 'candidate/paid';
    expect(assistantAvailability({ enabled: true, allowPaid: true, paidLifetimeMicroUsd: 100000 }).paidReady).toBe(false);
    process.env.ASSISTANT_GLOBAL_LIFETIME_MICRO_USD = '100000';
    process.env.ASSISTANT_GLOBAL_DAILY_MICRO_USD = '10000';
    process.env.ASSISTANT_GLOBAL_MONTHLY_MICRO_USD = '50000';
    expect(assistantAvailability({ enabled: true, allowPaid: true, paidLifetimeMicroUsd: 100000,
      paidDailyMicroUsd: 10000, paidMonthlyMicroUsd: 50000 }).paidReady).toBe(true);
  });

  test('rejects invented evidence, arbitrary function, malformed actions and payment assertion', () => {
    const text = 'Ajay ko 2 shampoo';
    const valid = { actions: [{ evidence: text, command: text, intent: 'add' }] };
    expect(validateAssistantPlan(valid, text)).toHaveLength(1);
    expect(() => validateAssistantPlan({ actions: [{ ...valid.actions[0], evidence: 'Ajay ko 4 shampoo' }] }, text)).toThrow();
    expect(() => validateAssistantPlan({ actions: [{ ...valid.actions[0], function: 'deleteOrder' }] }, text)).toThrow();
    expect(() => validateAssistantPlan({ actions: [{ ...valid.actions[0], command: 'Ajay ka bill cash mila, final karo' }] }, text)).toThrow();
    expect(() => validateAssistantPlan({ actions: [valid.actions[0], valid.actions[0]] }, text)).toThrow();
  });
});
