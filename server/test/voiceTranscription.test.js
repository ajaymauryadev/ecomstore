import { afterEach, expect, test, vi } from 'vitest';

const db = vi.hoisted(() => ({ productFilter: null }));
vi.mock('../src/models/VoiceBudget.js', () => ({ default: {
  updateOne: vi.fn().mockResolvedValue({}), findOneAndUpdate: vi.fn().mockResolvedValue({}),
} }));
vi.mock('../src/models/Product.js', () => ({ default: { find(filter) {
  db.productFilter = filter;
  return { select() { return this; }, limit() { return this; }, async lean() {
    return [{ _id: 'p1', name: 'Jeera', aliases: ['जीरा', 'jira'] }, { _id: 'p2', name: 'Rusk', aliases: ['रस्क'] },
      { name: 'Non-Stick Pan', aliases: [] }];
  } };
} } }));
import { transcribeVoice, voiceStatus } from '../src/services/voice.service.js';
import VoiceBudget from '../src/models/VoiceBudget.js';

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

test('paid Hindi sends bounded WAV only to Groq through OpenRouter after a quota reservation', async () => {
  for (const [name, value] of Object.entries({ VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'openrouter_groq',
    OPENROUTER_API_KEY: 'router', VOICE_PAID_HINDI: 'true' })) vi.stubEnv(name, value);
  const { encodeWav } = await import('../../client/src/components/pos/voiceCapture.js');
  const buffer = Buffer.from(encodeWav(new Float32Array(16000)));
  const clip = { file: { buffer, size: buffer.length, mimetype: 'audio/wav' }, tenantId: 'store', durationSeconds: 1 };
  const send = vi.fn(async () => ({ ok: true, json: async () => ({ text: 'रस्क एक पीस', usage: { cost: 0.00031 } }) }));
  vi.stubGlobal('fetch', send);
  expect(await transcribeVoice(clip)).toMatchObject({ text: 'रस्क एक पीस', actualCostUsd: 0.00031 });
  expect(VoiceBudget.findOneAndUpdate.mock.calls.at(-1)[0].period).toMatch(/^router-stt-/);
  const [url, options] = send.mock.calls[0];
  expect(url).toBe('https://openrouter.ai/api/v1/audio/transcriptions');
  expect(JSON.parse(options.body)).toMatchObject({ provider: { only: ['groq'], allow_fallbacks: false },
    model: 'openai/whisper-large-v3', language: 'hi', input_audio: { format: 'wav' } });
  expect(JSON.parse(options.body).prompt).toContain('जीरा');
  expect(JSON.parse(options.body).prompt).not.toContain('रुपये, किलो, ग्राम, पीस');
  buffer.writeUInt32LE(8000, 24);
  await expect(transcribeVoice(clip)).rejects.toMatchObject({ status: 400 });
  expect(send).toHaveBeenCalledTimes(1);
});

test('paid Gemini transcribes POS WAV through OpenRouter with store vocabulary and no bill write', async () => {
  for (const [name, value] of Object.entries({ VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'openrouter_gemini',
    OPENROUTER_API_KEY: 'router', VOICE_PAID_HINDI: 'true' })) vi.stubEnv(name, value);
  const { encodeWav } = await import('../../client/src/components/pos/voiceCapture.js');
  const buffer = Buffer.from(encodeWav(new Float32Array(16000)));
  const clip = { file: { buffer, size: buffer.length, mimetype: 'audio/wav' }, tenantId: 'store', durationSeconds: 1 };
  const send = vi.fn(async () => ({ ok: true, json: async () => ({ choices: [{ message: {
    content: 'अजय के नाम पे 20 की चीनी' } }], usage: { cost: 0.00042 } }) }));
  vi.stubGlobal('fetch', send);
  expect(voiceStatus()).toMatchObject({ ready: true, paidHindi: true, provider: 'OpenRouter · Gemini 3 Flash' });
  expect(await transcribeVoice(clip)).toMatchObject({ text: 'अजय के नाम पे 20 की चीनी', actualCostUsd: 0.00042 });
  expect(VoiceBudget.findOneAndUpdate.mock.calls.at(-1)[0].period).toMatch(/^router-stt-/);
  const [url, options] = send.mock.calls[0];
  expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
  const payload = JSON.parse(options.body);
  expect(payload).toMatchObject({ model: 'google/gemini-3-flash-preview', provider: { zdr: true },
    messages: [{ content: [{ type: 'text' }, { type: 'input_audio', input_audio: { format: 'wav' } }] }] });
  expect(payload.messages[0].content[0].text).toContain('जीरा');
  expect(payload.messages[0].content[0].text).not.toContain('जोड़ दो');
  expect(payload.messages[0].content[0].text).not.toContain('tenantId');
  expect(Buffer.from(payload.messages[0].content[1].input_audio.data, 'base64')).toEqual(buffer);
  send.mockImplementationOnce(async () => ({ ok: true, json: async () => ({ choices: [{ message: {
    content: 'एक दूध पैकेट\nएक बिस्कुट पैकेट' } }] }) }));
  expect((await transcribeVoice(clip)).text).toBe('एक दूध पैकेट, एक बिस्कुट पैकेट');
  buffer.writeUInt32LE(8000, 24);
  await expect(transcribeVoice(clip)).rejects.toMatchObject({ status: 400 });
  expect(send).toHaveBeenCalledTimes(2);
});

test.each([
  ['speech_minute', { freeMinutes: { 202612181342: 8 } }, '2026-12-18T13:43:00Z'],
  ['speech_daily', { freeDays: { '20261218_global': 100 }, freeMinutes: { 202612181342: 8 } }, '2026-12-19T00:00:00Z'],
  ['speech_daily', { freeDays: { '20261218_store': 100 } }, '2026-12-19T00:00:00Z'],
  ['speech_provider', null, '2026-12-18T13:42:35Z'],
])('reports the correct retry time for %s and never sends a locally blocked clip', async (code, usage, reset) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T13:42:12Z'));
  for (const [name, value] of Object.entries({ VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq',
    VOICE_STT_MODEL: 'whisper-large-v3', GROQ_API_KEY: 'test-key', VOICE_GROQ_FREE_VERIFIED: 'true',
    VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8' })) vi.stubEnv(name, value);
  VoiceBudget.findOne = vi.fn(() => ({ lean: async () => usage }));
  if (usage) VoiceBudget.findOneAndUpdate.mockResolvedValueOnce(null);
  const fetch = vi.fn().mockResolvedValue({ status: 429, headers: new Headers({ 'retry-after': '23' }) });
  vi.stubGlobal('fetch', fetch);
  const buffer = Buffer.alloc(1200);
  buffer.write('RIFF', 0); buffer.write('WAVE', 8);
  await expect(transcribeVoice({ file: { buffer, size: buffer.length, mimetype: 'audio/wav' },
    durationSeconds: 1, tenantId: 'store' })).rejects.toMatchObject({ code, status: 429, resetAt: Date.parse(reset) });
  expect(fetch).toHaveBeenCalledTimes(usage ? 0 : 1);
});

test('Groq receives a bounded store vocabulary and the configured Hindi language', async () => {
  for (const [name, value] of Object.entries({ VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq',
    VOICE_STT_LANGUAGE: 'hi', VOICE_STT_MODEL: 'whisper-large-v3', GROQ_API_KEY: 'test-key', VOICE_GROQ_FREE_VERIFIED: 'true',
    VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8' })) vi.stubEnv(name, value);
  let body;
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, options) => {
    body = options.body;
    return { ok: true, json: async () => ({ text: 'दस का जीरह' }) };
  }));
  const buffer = Buffer.alloc(1200);
  buffer.write('RIFF', 0); buffer.write('WAVE', 8);
  expect(await transcribeVoice({ file: { buffer, size: buffer.length, mimetype: 'audio/wav' },
    durationSeconds: 1, tenantId: 'store-a' })).toMatchObject({ text: 'दस का जीरह' });
  expect(db.productFilter).toMatchObject({ tenantId: 'store-a', isActive: true });
  expect(body.get('language')).toBe('hi');
  expect(body.get('model')).toBe('whisper-large-v3');
  expect(body.get('temperature')).toBe('0');
  expect(body.get('response_format')).toBe('verbose_json');
  expect(voiceStatus().provider).toBe('Groq Whisper V3');
  expect(body.get('prompt')).toContain('जीरा');
  expect(body.get('prompt')).toContain('Rusk');
  expect(body.get('prompt')).toContain('Non-Stick Pan');
  expect(body.get('prompt')).toContain('jira');
  expect(body.get('prompt').length).toBeLessThanOrEqual(420);
  const clip = { file: { buffer, size: buffer.length, mimetype: 'audio/wav' }, durationSeconds: 1, tenantId: 'store-a' };
  await transcribeVoice({ ...clip, recentProductIds: ['p2', 'other-tenant'] });
  expect(body.get('prompt')).toContain('Rusk, रस्क, Jeera');
  expect(body.get('prompt')).not.toMatch(/p2|other-tenant/);
  await transcribeVoice(clip);
  expect(body.get('prompt')).toContain('Jeera, Rusk');
  expect(body.get('prompt')).not.toContain('रुपये, किलो, ग्राम, पीस');
  const silence = { no_speech_prob: 0.99, avg_logprob: -1.4 };
  for (const segments of [[silence, silence], [silence, { no_speech_prob: 0.01, avg_logprob: -0.2 }]]) {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ text: 'दस का जीरा', segments }) })));
    if (segments[1] === silence) await expect(transcribeVoice(clip)).rejects.toMatchObject({ status: 422 });
    else expect(await transcribeVoice(clip)).toMatchObject({ text: 'दस का जीरा' });
  }
});
test('the default speech limit accepts a 13-second segment and rejects over 15 seconds', async () => {
  for (const [name, value] of Object.entries({ VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'openrouter_groq',
    OPENROUTER_API_KEY: 'router', VOICE_PAID_HINDI: 'true' })) vi.stubEnv(name, value);
  const { encodeWav } = await import('../../client/src/components/pos/voiceCapture.js');
  const buffer = Buffer.from(encodeWav(new Float32Array(13 * 16000)));
  const file = { buffer, size: buffer.length, mimetype: 'audio/wav' };
  const send = vi.fn(async () => ({ ok: true, json: async () => ({ text: 'दस रुपये की मिर्च' }) }));
  vi.stubGlobal('fetch', send);
  expect((await transcribeVoice({ file, durationSeconds: 13, tenantId: 'store' })).text).toBe('दस रुपये की मिर्च');
  await expect(transcribeVoice({ file, durationSeconds: 15.1, tenantId: 'store' }))
    .rejects.toMatchObject({ status: 400, message: 'एक बार में 15 सेकंड तक बोलिए।' });
  expect(send).toHaveBeenCalledTimes(1);
});
test('an unapproved speech model cannot make the voice service ready', () => {
  for (const [name, value] of Object.entries({ VOICE_ENABLED: 'true', VOICE_STT_PROVIDER: 'groq',
    VOICE_STT_MODEL: 'unknown-paid-model', GROQ_API_KEY: 'test-key', VOICE_GROQ_FREE_VERIFIED: 'true',
    VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8' })) vi.stubEnv(name, value);
  expect(voiceStatus().ready).toBe(false);
});
