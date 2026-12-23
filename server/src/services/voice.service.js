import VoiceBudget from '../models/VoiceBudget.js';

const providers = {
  openrouter_groq: { url: 'https://openrouter.ai/api/v1/audio/transcriptions', model: 'openai/whisper-large-v3', key: 'OPENROUTER_API_KEY' },
  openrouter_gemini: { url: 'https://openrouter.ai/api/v1/chat/completions', model: 'google/gemini-3-flash-preview', key: 'OPENROUTER_API_KEY' },
  groq: { url: 'https://api.groq.com/openai/v1/audio/transcriptions', model: 'whisper-large-v3-turbo', key: 'GROQ_API_KEY' },
};
const groqModels = new Set(['whisper-large-v3-turbo', 'whisper-large-v3']);
const allowed = new Set(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav']);
const active = new Map();
const MAX_ACTIVE = 2;
const vocabulary = new Map();

async function catalogGroups(tenantId) {
  const key = String(tenantId);
  const cached = vocabulary.get(key);
  if (cached && cached.until > Date.now()) return cached.groups;
  try {
    const { default: Product } = await import('../models/Product.js');
    const products = await Product.find({ tenantId, isActive: true }).select('name aliases').limit(64).lean();
    const groups = products.map(({ _id, name, aliases = [] }) => {
      const hindi = aliases.find(alias => /[\u0900-\u097f]/u.test(alias));
      const terms = [name, hindi, ...aliases.filter(alias => alias !== hindi)].filter(Boolean).slice(0, 4)
        .map(term => term.replace(/[^\p{L}\p{M}\p{N} -]/gu, ' ').replace(/\s+/g, ' ').trim());
      return { id: String(_id), terms };
    });
    if (vocabulary.size >= 100) vocabulary.delete(vocabulary.keys().next().value);
    vocabulary.set(key, { groups, until: Date.now() + 60_000 });
    return groups;
  } catch { return []; }
}

async function catalogPrompt(tenantId, recentProductIds, labelsOnly = false) {
  const groups = await catalogGroups(tenantId);
  const seen = new Set();
  // Give short Hindi clips context without suggesting that payment was received.
  let text = labelsOnly ? '' : 'दुकान में सामान और बिल के बारे में हिंदी बातचीत। रुपये, किलो, ग्राम, पीस। सामान';
  const append = term => {
    if (!term || term.length > 50 || seen.has(term.toLowerCase()) || text.length + term.length + 2 > 420) return;
    seen.add(term.toLowerCase());
    text += (text ? ', ' : '') + term;
  };
  // Cache only store labels. Prioritize bilingual labels on this socket without
  // sending a customer, an identifier, a price or a previous transcript.
  for (const id of recentProductIds.slice(0, 3)) {
    groups.find(group => group.id === id)?.terms.slice(0, 2).forEach(append);
  }
  for (let round = 0; round < 4; round++) for (const group of groups) append(group.terms[round]);
  return text;
}

function audioType(file) {
  const type = file?.mimetype?.split(';')[0]?.toLowerCase();
  const bytes = file?.buffer;
  if (!allowed.has(type) || !Buffer.isBuffer(bytes) || bytes.length !== file.size) return null;
  if (type === 'audio/webm' && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'webm';
  if (type === 'audio/ogg' && bytes.toString('ascii', 0, 4) === 'OggS') return 'ogg';
  if (type === 'audio/mp4' && bytes.toString('ascii', 4, 8) === 'ftyp') return 'm4a';
  if (type === 'audio/wav' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  return null;
}

export function voiceStatus() {
  const provider = process.env.VOICE_STT_PROVIDER || 'browser';
  if (provider === 'openrouter_groq' || provider === 'openrouter_gemini') {
    const ready = process.env.VOICE_ENABLED === 'true' && !!process.env.OPENROUTER_API_KEY &&
      process.env.VOICE_PAID_HINDI === 'true';
    return { ready, paidHindi: true, provider: provider === 'openrouter_gemini' ?
      'OpenRouter · Gemini 3 Flash' : 'OpenRouter · Groq Whisper V3',
      reason: ready ? null : 'Hindi audio service unavailable.' };
  }
  if (provider === 'browser') {
    const ready = process.env.VOICE_ENABLED === 'true' && process.env.VOICE_BROWSER_STREAMING !== 'false';
    return { ready, browserOnly: true, provider: ready ? 'Browser speech recognition' : null,
      reason: ready ? null : 'Live speech is disabled. Use manual POS.' };
  }
  const model = process.env.VOICE_STT_MODEL || providers.groq.model;
  const limit = Number(process.env.VOICE_GROQ_DAILY_REQUESTS || 0);
  const minuteLimit = Number(process.env.VOICE_GROQ_MINUTE_REQUESTS || 8);
  const ready = process.env.VOICE_ENABLED === 'true' && provider === 'groq' && groqModels.has(model) &&
    process.env.VOICE_GROQ_FREE_VERIFIED === 'true' &&
    Boolean(process.env.GROQ_API_KEY) &&
    Number.isSafeInteger(limit) && limit > 0 && limit <= 100 &&
    Number.isSafeInteger(minuteLimit) && minuteLimit > 0 && minuteLimit <= 8;
  return { ready, provider: ready ? model === 'whisper-large-v3' ? 'Groq Whisper V3' : 'Groq Whisper Turbo' : null,
    reason: ready ? null : 'Speech is unavailable. Use manual POS.' };
}

export class VoiceError extends Error { constructor(message, status = 503) { super(message); this.status = status; } }

function quotaWindow(tenantId, now = Date.now()) {
  const stamp = new Date(now).toISOString();
  const day = stamp.slice(0, 10).replaceAll('-', '');
  const paid = ['openrouter_groq', 'openrouter_gemini'].includes(process.env.VOICE_STT_PROVIDER);
  return { period: (paid ? 'router-stt-' : 'groq-') + stamp.slice(0, 7), store: 'freeDays.' + day + '_' + tenantId,
    global: 'freeDays.' + day + '_global', minute: 'freeMinutes.' + stamp.slice(0, 16).replace(/[-:T]/g, ''),
    dailyLimit: paid ? 200 : Number(process.env.VOICE_GROQ_DAILY_REQUESTS),
    minuteLimit: paid ? 20 : Number(process.env.VOICE_GROQ_MINUTE_REQUESTS || 8),
    now };
}

function cooldown(code, message, resetAt) {
  return Object.assign(new VoiceError(message, 429), { code, resetAt });
}

// Status reads are advisory. The atomic reservation below is the authority across counters.
export async function speechQuota(tenantId, window = quotaWindow(tenantId)) {
  const { period, store, global, minute, dailyLimit, minuteLimit, now } = window;
  const usage = await VoiceBudget.findOne({ period }, { [store]: 1, [global]: 1, [minute]: 1 }).lean();
  const count = (path) => {
    const [group, key] = path.split('.');
    return usage?.[group]?.[key] || 0;
  };
  if (count(global) >= dailyLimit || count(store) >= dailyLimit)
    return cooldown('speech_daily', 'Daily speech limit reached. Use manual POS.', now - now % 86400000 + 86400000);
  if (count(minute) >= minuteLimit)
    return cooldown('speech_minute', 'Speech minute limit reached. Use manual POS.', now - now % 60000 + 60000);
  return null;
}

export async function transcribeVoice({ file, durationSeconds, tenantId, recentProductIds = [] }) {
  if (process.env.VOICE_ENABLED !== 'true') throw new VoiceError('Voice service is disabled. Use manual POS.');
  const extension = audioType(file);
  if (!extension || file.size < 1000 || file.size > 2_000_000) throw new VoiceError('Record a short supported audio clip.', 400);
  const seconds = Number(durationSeconds);
  const maxSeconds = Math.min(Number(process.env.VOICE_MAX_AUDIO_SECONDS) || 15, 15);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new VoiceError('आवाज़ साफ़ रिकॉर्ड नहीं हुई। फिर बोलिए।', 400);
  if (seconds > maxSeconds) throw new VoiceError(`एक बार में ${maxSeconds} सेकंड तक बोलिए।`, 400);
  const name = process.env.VOICE_STT_PROVIDER || 'browser';
  const paid = name === 'openrouter_groq' || name === 'openrouter_gemini';
  const gemini = name === 'openrouter_gemini';
  if (paid && (!voiceStatus().ready || extension !== 'wav' || file.size > 480044 ||
      file.buffer.readUInt16LE(20) !== 1 || file.buffer.readUInt16LE(22) !== 1 ||
      file.buffer.readUInt32LE(24) !== 16000 || file.buffer.readUInt16LE(34) !== 16 ||
      file.buffer.toString('ascii', 36, 40) !== 'data' || file.buffer.readUInt32LE(40) !== file.size - 44))
    throw new VoiceError('Hindi speech needs a short 16 kHz mono WAV clip.', 400);
  if (name === 'browser') throw new VoiceError('Use Live Hindi on this counter. Server audio uploads are disabled.', 503);
  if (name === 'mock') {
    if (process.env.NODE_ENV !== 'test' || process.env.VOICE_TEST_ALLOW_MOCK !== 'true')
      throw new VoiceError('Mock speech is unavailable. Use manual POS.');
    return { text: process.env.VOICE_MOCK_TRANSCRIPT || 'दो साबुन', estimatedCostUsd: 0, actualCostUsd: null };
  }
  // Paid speech requires a separate, verified cost contract. Never fall back to it.
  if (name === 'openrouter') throw new VoiceError('Paid speech is disabled. Use text or manual POS.');
  if (name === 'groq' && !voiceStatus().ready) throw new VoiceError('Verified free speech is unavailable. Use text or manual POS.');
  const provider = providers[name];
  if (!provider) throw new VoiceError('Speech provider is not configured.');
  const key = process.env[provider.key];
  if (!key) throw new VoiceError('Speech service key is missing. Use manual POS.');
  const concurrent = active.get(String(tenantId)) || 0;
  if (concurrent >= MAX_ACTIVE) throw new VoiceError('Another speech request is processing. Retry shortly.', 429);
  active.set(String(tenantId), concurrent + 1);
  try {
  // A shared organization cap prevents per-store quotas exceeding the configured free allowance.
  if (name === 'groq' || paid) {
    const window = quotaWindow(tenantId);
    const { period, store, global, minute, dailyLimit, minuteLimit } = window;
    await VoiceBudget.updateOne({ period }, { $setOnInsert: { period } }, { upsert: true });
    const quota = await VoiceBudget.findOneAndUpdate({ period,
      [store]: { $not: { $gte: dailyLimit } }, [global]: { $not: { $gte: dailyLimit } },
      [minute]: { $not: { $gte: minuteLimit } } },
    { $inc: { [store]: 1, [global]: 1, [minute]: 1 } }, { projection: { _id: 1 } });
    if (!quota) throw await speechQuota(tenantId, window) || new VoiceError('Speech limit reached. Retry shortly.', 429);
  }
  const form = new FormData();
  form.append('file', new Blob([file.buffer], { type: file.mimetype }), `speech.${extension}`);
  form.append('model', name === 'groq' ? process.env.VOICE_STT_MODEL || provider.model : provider.model);
  const language = process.env.VOICE_STT_LANGUAGE || 'auto';
  if (['hi', 'en'].includes(language)) form.append('language', language);
  // Whisper may repeat a generic prompt as recognized speech on a short clip.
  // Give it only verified store labels; Gemini keeps its explicit instruction.
  const prompt = await catalogPrompt(tenantId, recentProductIds, name !== 'openrouter_gemini');
  if (prompt) form.append('prompt', prompt);
  form.append('temperature', '0');
  form.append('response_format', 'verbose_json');
  try {
    const headers = { Authorization: `Bearer ${key}` };
    if (paid) headers['Content-Type'] = 'application/json';
    const body = gemini ? JSON.stringify({ model: provider.model, temperature: 0, max_tokens: 240,
      provider: { zdr: true }, messages: [{ role: 'user', content: [
        { type: 'text', text: 'Listen to this Hindi or Hinglish grocery POS audio and transcribe the spoken words in Hindi. ' +
          'Preserve every number, customer name and product. Use this store vocabulary for spelling only: ' + prompt +
          '. Separate spoken item phrases with commas. If a word remains unclear, write [अस्पष्ट] instead of guessing. Output only the transcript.' },
        { type: 'input_audio', input_audio: { format: 'wav', data: file.buffer.toString('base64') } },
      ] }] }) : paid ? JSON.stringify({ model: provider.model, language: 'hi', temperature: 0,
      ...(prompt && { prompt }),
      input_audio: { format: 'wav', data: file.buffer.toString('base64') },
      response_format: 'verbose_json', provider: { only: ['groq'], allow_fallbacks: false } }) : form;
    const response = await fetch(provider.url, { method: 'POST', headers, body, signal: AbortSignal.timeout(paid ? 8000 : 15000) });
    if (response.status === 429) {
      const delay = Number(response.headers?.get('retry-after'));
      throw cooldown('speech_provider', 'Speech provider rate limit reached. Use manual POS.',
        Date.now() + (delay > 0 && Number.isFinite(delay) ? Math.min(delay, 86400) : 60) * 1000);
    }
    if (!response.ok) throw new VoiceError('Speech provider unavailable. Use manual POS.');
    const json = await response.json();
    const transcript = gemini && typeof json.choices?.[0]?.message?.content === 'string' ?
      json.choices[0].message.content.replace(/,?\s*[\r\n]+\s*/gu, ', ') : json.text;
    const silence = Array.isArray(json.segments) && json.segments.length &&
      json.segments.every(segment => segment?.no_speech_prob > 0.6 && segment.avg_logprob < -1);
    if (silence || typeof transcript !== 'string' || !transcript.trim())
      throw new VoiceError('No speech recognized. Retry or type the command.', 422);
    if (transcript.length > 500) throw new VoiceError('Speech was too long. Retry with a shorter command.', 422);
    return { text: transcript.trim(), estimatedCostUsd: null, actualCostUsd: paid ? json.usage?.cost ?? null : null };
  } catch (error) {
    if (error instanceof VoiceError) throw error;
    throw new VoiceError('Speech request timed out or failed. Use manual POS.');
  }
  } finally {
    const remaining = (active.get(String(tenantId)) || 1) - 1;
    if (remaining > 0) active.set(String(tenantId), remaining);
    else active.delete(String(tenantId));
  }
}
