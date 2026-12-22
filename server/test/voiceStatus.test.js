import { afterEach, expect, test, vi } from 'vitest';
vi.mock('../src/models/VoiceBudget.js', () => ({ default: {} }));
import { voiceStatus } from '../src/services/voice.service.js';

afterEach(() => vi.unstubAllEnvs());

test('Groq on OpenRouter requires separate paid Hindi opt-in and a router key', () => {
  vi.stubEnv('VOICE_ENABLED', 'true');
  vi.stubEnv('VOICE_STT_PROVIDER', 'openrouter_groq');
  vi.stubEnv('OPENROUTER_API_KEY', 'fixture');
  vi.stubEnv('VOICE_PAID_HINDI', 'false');
  expect(voiceStatus().ready).toBe(false);
  vi.stubEnv('VOICE_PAID_HINDI', 'true');
  expect(voiceStatus()).toMatchObject({ paidHindi: true, ready: true });
  vi.stubEnv('OPENROUTER_API_KEY', '');
  expect(voiceStatus().ready).toBe(false);
});

test('browser-only voice is independent of the server transcription key and quota', async () => {
  vi.stubEnv('VOICE_ENABLED', 'true');
  vi.stubEnv('VOICE_STT_PROVIDER', 'browser');
  vi.stubEnv('VOICE_BROWSER_STREAMING', 'true');
  vi.stubEnv('GROQ_API_KEY', '');
  vi.stubEnv('VOICE_GROQ_DAILY_REQUESTS', '0');
  expect(voiceStatus()).toMatchObject({ ready: true, browserOnly: true });
  const { transcribeVoice } = await import('../src/services/voice.service.js');
  const buffer = Buffer.alloc(1200);
  buffer.write('RIFF', 0); buffer.write('WAVE', 8);
  await expect(transcribeVoice({ file: { buffer, size: buffer.length, mimetype: 'audio/wav' },
    durationSeconds: 1, tenantId: 'store' })).rejects.toMatchObject({ status: 503 });
  vi.stubEnv('VOICE_BROWSER_STREAMING', 'false');
  expect(voiceStatus().ready).toBe(false);
});

test('configured free Groq speech is available before the device pilot', () => {
  vi.stubEnv('VOICE_ENABLED', 'true');
  vi.stubEnv('VOICE_STT_PROVIDER', 'groq');
  vi.stubEnv('VOICE_STT_MODEL', 'whisper-large-v3-turbo');
  vi.stubEnv('GROQ_API_KEY', 'test-key');
  vi.stubEnv('VOICE_GROQ_FREE_VERIFIED', 'true');
  vi.stubEnv('VOICE_GROQ_DAILY_REQUESTS', '100');
  vi.stubEnv('VOICE_GROQ_MINUTE_REQUESTS', '8');
  vi.stubEnv('VOICE_REAL_SPEECH_VALIDATED', 'false');
  expect(voiceStatus()).toMatchObject({ ready: true, provider: 'Groq Whisper Turbo' });
});

test('speech stays unavailable without a key, free-plan verification, or a valid quota', () => {
  vi.stubEnv('VOICE_ENABLED', 'true');
  vi.stubEnv('VOICE_STT_PROVIDER', 'groq');
  vi.stubEnv('GROQ_API_KEY', 'test-key');
  vi.stubEnv('VOICE_GROQ_FREE_VERIFIED', 'true');
  vi.stubEnv('VOICE_GROQ_DAILY_REQUESTS', '100');
  vi.stubEnv('VOICE_GROQ_MINUTE_REQUESTS', '8');
  for (const [name, value] of [['GROQ_API_KEY', ''], ['VOICE_GROQ_FREE_VERIFIED', 'false'],
    ['VOICE_GROQ_DAILY_REQUESTS', '101'], ['VOICE_GROQ_MINUTE_REQUESTS', '9']]) {
    vi.stubEnv(name, value);
    expect(voiceStatus().ready).toBe(false);
    vi.stubEnv(name, { GROQ_API_KEY: 'test-key', VOICE_GROQ_FREE_VERIFIED: 'true',
      VOICE_GROQ_DAILY_REQUESTS: '100', VOICE_GROQ_MINUTE_REQUESTS: '8' }[name]);
  }
});
