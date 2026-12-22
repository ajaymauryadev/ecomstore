import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const small = 'openai/gpt-oss-20b', large = 'openai/gpt-oss-120b', free = 'fixture/chat:free';
const json = value => ({ ok: true, json: async () => value });
const reply = json({ choices: [{ message: { content: JSON.stringify({
  kind: 'remove_item', numberSpan: '', productSpan: 'जीरा',
}) } }] });
const limited = { ok: false, status: 429, headers: new Headers({ 'Retry-After': '864' }) };
let interpret, calls;
function fixture(responses, price = '0') {
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return json({ data: url.includes('openrouter') ? [
      { id: free, supported_parameters: ['tools', 'structured_outputs'], pricing: { prompt: price, completion: '0' } },
    ] : [{ id: small }, { id: large }] });
    const { model } = JSON.parse(options.body);
    calls.push(model);
    expect(options.headers.Authorization).toBe(model === free || model === 'openai/gpt-4.1-nano' ? 'Bearer router-fixture' : 'Bearer groq-fixture');
    return responses.shift();
  }));
}
beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  calls = [];
  vi.stubEnv('RETAIL_INTENT_LLM_ENABLED', 'true');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'groq');
  vi.stubEnv('RETAIL_INTENT_GROQ_FREE_VERIFIED', 'true');
  vi.stubEnv('RETAIL_INTENT_MODEL', small);
  vi.stubEnv('GROQ_API_KEY', 'groq-fixture');
  vi.stubEnv('OPENROUTER_API_KEY', 'router-fixture');
  vi.stubEnv('RETAIL_INTENT_OPENROUTER_FALLBACK', free);
  const { interpretWithProvider } = await import('../src/services/retailIntentProvider.js');
  interpret = () => interpretWithProvider('जीरा हटा दीजिए');
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('OpenRouter uses only a single validated tool decision and only fails over on unavailability', async () => {
  const router = 'fixture/router:free';
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', router);
  const tool = { type: 'function', function: { name: 'retail_intent', arguments: JSON.stringify({
    kind: 'remove_item', numberSpan: '', productSpan: 'जीरा',
  }) } };
  const outputs = [[], [tool, tool], [{ ...tool, function: { ...tool.function, name: 'finalize' } }],
    [{ ...tool, function: { ...tool.function, arguments: '{' } }], [tool]];
  let registry = 0;
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    expect(url.startsWith('https://openrouter.ai/api/v1/')).toBe(true);
    if (url.endsWith('/models')) {
      registry++;
      return json({ data: [router, free].map(id => ({ id, supported_parameters: ['tools', 'tool_choice'],
        pricing: { prompt: '0', completion: '0' } })) });
    }
    const payload = JSON.parse(options.body);
    expect(payload.tools[0].function.name).toBe('retail_intent');
    expect(payload.tool_choice).toBe('required');
    expect(payload.response_format).toBeUndefined();
    calls.push(payload.model);
    if (calls.length === 1) return limited;
    return json({ choices: [{ message: { tool_calls: outputs.shift() } }] });
  }));
  const { warmVoiceIntent } = await import('../src/services/retailIntentProvider.js');
  warmVoiceIntent();
  for (let i = 0; i < 4; i++) expect(await interpret()).toBeNull();
  expect((await interpret()).action.kind).toBe('remove_item');
  expect(registry).toBe(1);
  expect(calls).toEqual([router, free, free, free, free, free]);
});

test('a slow OpenRouter request never disables the next utterance', async () => {
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', free);
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/models')) return json({ data: [{ id: free,
      supported_parameters: ['tools', 'structured_outputs'], pricing: { prompt: '0', completion: '0' } }] });
    calls.push(url);
    if (calls.length === 1) throw new DOMException('slow request', 'TimeoutError');
    return reply;
  }));
  await expect(interpret()).rejects.toMatchObject({ status: 503 });
  expect((await interpret()).action.kind).toBe('remove_item');
  expect(calls).toHaveLength(2);
});

test('OpenRouter shares one five second window across interpretation and translation', async () => {
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', 'fixture/primary:free');
  const { withIntentBudget, intentFailureMessage } = await import('../src/services/retailIntentProvider.js');
  const timeouts = vi.spyOn(AbortSignal, 'timeout');
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (url.endsWith('/models')) return json({ data: ['fixture/primary:free', free].map(id =>
      ({ id, supported_parameters: ['tools', 'structured_outputs'], pricing: { prompt: '0', completion: '0' } })) });
    calls.push(JSON.parse(options.body).model);
    if (calls.length === 3) return reply;
    vi.advanceTimersByTime(calls.length === 1 ? 2800 : 2200);
    throw new DOMException('slow request', 'TimeoutError');
  }));
  try {
    await withIntentBudget(async () => {
      const failure = await interpret().catch(error => error);
      expect(intentFailureMessage(failure)).toContain('समय पर');
      await expect(interpret()).rejects.toMatchObject({ timeout: true });
    });
    expect(calls).toEqual(['fixture/primary:free', free]);
    expect(timeouts.mock.calls.slice(-2)).toEqual([[2800], [2200]]);
    expect((await withIntentBudget(interpret)).action.kind).toBe('remove_item');
  } finally { timeouts.mockRestore(); }
});

test('a model-specific 429 skips the full retry window, then probes the primary again', async () => {
  fixture([limited, reply, reply, reply]);
  expect((await interpret()).action.kind).toBe('remove_item');
  vi.advanceTimersByTime(863000);
  await interpret();
  vi.advanceTimersByTime(1001);
  await interpret();
  expect(calls).toEqual([small, large, large, small]);
});
test('only transport failures can reach the opted-in free provider', async () => {
  fixture([limited, { ok: false, status: 503 }, reply]);
  expect((await interpret()).action.kind).toBe('remove_item');
  expect(calls).toEqual([small, large, free]);
});
test('a paid registry entry is blocked even with a free-looking suffix', async () => {
  fixture([limited, limited, reply], '0.001');
  await expect(interpret()).rejects.toMatchObject({ status: 429 });
  expect(calls).toEqual([small, large]);
});
test('unknown decisions, malformed output and unauthorized keys cannot trigger fallback', async () => {
  fixture([json({ choices: [] }), json({ choices: [{ message: { content: JSON.stringify({
    kind: 'unknown', productSpan: '', numberSpan: '',
  }) } }] }), { ok: false, status: 401 }]);
  expect(await interpret()).toBeNull();
  expect(await interpret()).toBeNull();
  await expect(interpret()).rejects.toMatchObject({ status: 401 });
  expect(calls).toEqual([small, small, small]);
});

test('paid browser opt-in makes one bounded text request only on the marked turn', async () => {
  vi.stubEnv('VOICE_PAID_TEXT', 'openai/gpt-4.1-nano');
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  vi.stubEnv('RETAIL_INTENT_MODEL', free);
  fixture([reply, reply]);
  const { withIntentBudget } = await import('../src/services/retailIntentProvider.js');
  await withIntentBudget(async () => {
    await interpret();
    expect(await interpret()).toBeNull();
  }, true);
  expect(calls).toEqual(['openai/gpt-4.1-nano']);
  await withIntentBudget(interpret);
  expect(calls).toEqual(['openai/gpt-4.1-nano', free]);
});
test('Groq hosted text model is pinned through OpenRouter with one request', async () => {
  vi.stubEnv('VOICE_PAID_TEXT', small);
  vi.stubEnv('RETAIL_INTENT_PROVIDER', 'openrouter');
  const send = vi.fn(async () => reply);
  vi.stubGlobal('fetch', send);
  const { withIntentBudget } = await import('../src/services/retailIntentProvider.js');
  await withIntentBudget(interpret, true);
  expect(send).toHaveBeenCalledTimes(1);
  const [url, options] = send.mock.calls[0];
  expect(url).toContain('openrouter.ai');
  expect(JSON.parse(options.body)).toMatchObject({ model: small, provider: { only: ['groq'], allow_fallbacks: false } });
});
