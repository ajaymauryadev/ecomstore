import { PERMISSIONS } from '../constants/permissions.js';
import { transcribeVoice, voiceStatus } from './voice.service.js';
import { understandVoiceUtterance } from './retailConversation.service.js';
import { executeVoiceBilling } from './voiceBilling.service.js';
import { warmVoiceIntent } from './retailIntentProvider.js';
import { currentSocketUser, socketPermissions } from '../config/socket.js';
import { MemoryStore } from 'express-rate-limit';
import { realtimeEnabled } from './realtimeEnabled.js';
import { appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function traceTurn(event) {
  const until = Number(process.env.VOICE_TRACE_UNTIL);
  if (process.env.NODE_ENV !== 'development' || !(until > Date.now() && until - Date.now() <= 1800000)) return;
  void appendFile(join(tmpdir(), 'kirana-voice-' + until + '.log'),
    JSON.stringify({ at: new Date(), ...event }) + '\n').catch(() => {});
}

const MAX_AUDIO = 2_000_000;
const browserLimit = new MemoryStore();
browserLimit.init({ windowMs: 60_000 });
const browserEnabled = () => voiceStatus().ready && !voiceStatus().paidHindi && process.env.VOICE_BROWSER_STREAMING !== 'false';
const browserMode = 'browser_stream';
const audioMode = 'vad_segmented_utterances';
const counterLocks = new Map();
const counterDepth = new Map();
async function serialized(key, task) {
  const depth = counterDepth.get(key) || 0;
  if (depth >= 3) throw new Error('Counter is busy. Say it again shortly.');
  counterDepth.set(key, depth + 1);
  const previous = counterLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  counterLocks.set(key, current);
  try { await previous; return await task(); }
  finally { release(); if (counterLocks.get(key) === current) counterLocks.delete(key);
    const remaining = (counterDepth.get(key) || 1) - 1;
    if (remaining) counterDepth.set(key, remaining); else counterDepth.delete(key); }
}
/** @typedef {{type:'session',status:'listening'|'paused'|'stopped'}} VoiceSessionEvent */
/** @typedef {{type:'transcript.final',utteranceId:string,text:string,mode:'vad_segmented_utterances'|'browser_stream'}} VoiceTranscriptEvent */
/** @typedef {{type:'clarification',utteranceId:string,message:string}} VoiceClarificationEvent */
/** @typedef {{type:'operation.result',utteranceId:string,status:string,message:string,bill?:object,order?:object}} VoiceOperationEvent */
/** @typedef {{type:'audio.response',utteranceId:string,text:string,mimeType:string|null,audio?:Buffer|null,fallback:boolean}} VoiceAudioEvent */
/** @typedef {{type:'error',utteranceId?:string,message:string}} VoiceErrorEvent */

export function emitVoiceClarification(socket, utteranceId, message) {
  if (!/^[a-f0-9-]{36}$/i.test(utteranceId || '') || typeof message !== 'string' || !message.trim()) return;
  /** @type {VoiceClarificationEvent} */
  const event = { type: 'clarification', utteranceId, message: message.slice(0, 300) };
  socket.emit('voice:clarification', event);
}

export function speechConfig(mode = voiceStatus().browserOnly ? browserMode : audioMode) {
  const ttsReady = Boolean(process.env.ELEVENLABS_API_KEY && process.env.ELEVENLABS_VOICE_ID);
  return { ...voiceStatus(), realtimePrototype: realtimeEnabled(), sttMode: mode, partialTranscripts: mode === browserMode,
    browserStreaming: browserEnabled(), ...(mode === browserMode && { provider: 'Browser speech recognition' }),
    tts: ttsReady ? 'ElevenLabs multilingual v2' : 'browser_fallback' };
}

export async function synthesizeReply(text, signal) {
  const key = process.env.ELEVENLABS_API_KEY;
  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!key || !voiceId) return null;
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`, {
    method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok) throw new Error('Speech playback provider unavailable');
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > MAX_AUDIO) throw new Error('Speech playback response invalid');
  return bytes;
}

function spokenHindi(message) {
  return String(message)
    .replace(/Jod diya\./gu, 'जोड़ दिया।')
    .replace(/Hata diya\./gu, 'हटा दिया।')
    .replace(/Badal diya\./gu, 'बदल दिया।')
    .replace(/Bill saaf kiya\./gu, 'बिल खाली कर दिया।')
    .replace(/Naya bill shuru\./gu, 'नया बिल शुरू हो गया।')
    .replace(/Bill rok diya\./gu, 'बिल रोक दिया।')
    .replace(/Bill cancel kiya\./gu, 'बिल रद्द कर दिया।')
    .replace(/Bill nahi badla\. Phir se boliye\./gu, 'बिल नहीं बदला। फिर से बोलिए।')
    .replace(/Pehle hi sun liya\./gu, 'पहले ही सुन लिया।')
    .replace(/Pichhla badlav wapas\./gu, 'पिछला बदलाव वापस कर दिया।')
    .replace(/Raseed taiyar hai\./gu, 'रसीद तैयार है।')
    .replace(/(\d+)(?:\.00)? rupaye/gu, '$1 रुपये')
    .replace(/\bhue\./gu, 'हुए।')
    .replace(/\bmile\./gu, 'मिले।')
    .replace(/\bwapas\./gu, 'वापस।');
}

export function registerVoiceSession(socket) {
  if (!socket.user?.tenantId || !['store_owner', 'staff', 'packer', 'delivery'].includes(socket.user.role) ||
      !socket.permissions?.includes(PERMISSIONS.POS_ACCESS)) return;
  let active = false;
  let busy = false;
  let generation = 0;
  let controller = null;
  let replySequence = 0;
  let sessionId = null;
  let mode = audioMode;
  let counterId = 'default';
  let recent = null;
  let vocabulary = null;
  const cancel = () => {
    recent = null;
    vocabulary = null;
    generation += 1;
    replySequence += 1;
    active = false;
    controller?.abort();
  };
  socket.on('voice:session', (event = {}, ack) => {
    if (!['start', 'pause', 'resume', 'stop'].includes(event.action)) return ack?.({ ok: false, error: 'Invalid session action' });
    if (event.action === 'start' || event.action === 'resume') {
      const config = voiceStatus();
      if (!config.ready) return ack?.({ ok: false, error: 'Speech unavailable. Use manual POS.' });
      const nextMode = event.mode ?? (event.action === 'resume' ? mode : audioMode);
      if (nextMode === audioMode ? config.browserOnly : nextMode !== browserMode || !browserEnabled() || !event.sessionId)
        return ack?.({ ok: false, error: 'Speech mode unavailable.' });
      if (event.sessionId && !/^[a-f0-9-]{36}$/i.test(event.sessionId))
        return ack?.({ ok: false, error: 'Invalid voice session.' });
      const nextCounter = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,79}$/.test(event.counterId || '') ? event.counterId : 'default';
      if (event.action === 'start' || nextMode !== mode || nextCounter !== counterId || event.sessionId && sessionId !== event.sessionId) cancel();
      mode = nextMode;
      sessionId = event.sessionId || sessionId || '00000000-0000-4000-8000-000000000000';
      counterId = nextCounter;
      active = true;
      if (event.action === 'start' && config.browserOnly) warmVoiceIntent();
    } else cancel();
    const status = active ? 'listening' : event.action === 'pause' ? 'paused' : 'stopped';
    socket.emit('voice:session', { type: 'session', status });
    ack?.({ ok: true, status, config: speechConfig(mode) });
  });
  socket.on('voice:utterance', async (event = {}, ack) => {
    const { utteranceId, audio, mimeType, durationSeconds } = event;
    const bytes = Buffer.isBuffer(audio) ? audio : audio instanceof ArrayBuffer ? Buffer.from(audio) : null;
    const browser = mode === browserMode;
    const valid = browser ? browserEnabled() && event.type === 'transcript.final' && event.sessionId === sessionId &&
      audio === undefined && typeof event.text === 'string' && event.text.length <= 500 && event.text.trim().length > 0 :
      event.text === undefined && event.type === undefined && bytes && bytes.length >= 1000 && bytes.length <= MAX_AUDIO &&
      ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav'].includes(mimeType) &&
      Number.isFinite(durationSeconds) && durationSeconds > 0 && durationSeconds <= 15;
    if (!active || busy || !/^[a-f0-9-]{36}$/i.test(utteranceId || '') || !valid)
      return ack?.({ ok: false, error: busy ? 'Speech is processing; retry after it finishes.' : 'Invalid or inactive utterance.' });
    busy = true;
    controller?.abort();
    const replyId = ++replySequence;
    const captured = generation;
    const requestController = new AbortController();
    controller = requestController;
    const started = Date.now();
    let sttMs = null, billingMs = null, llmCalls = 0, action = 'none', status = 'cancelled';
    ack?.({ ok: true, utteranceId });
    try {
      // Browser finals are untrusted text. Only the authenticated server may derive actions.
      if (browser) {
        const usage = await browserLimit.increment(socket.user.tenantId + ':' + socket.user.userId);
        if (usage.totalHits > 30) throw Object.assign(new Error('Live speech minute limit reached. Use manual POS.'),
          { status: 429, code: 'browser_minute', resetAt: usage.resetTime.getTime() });
      }
      const recentProductIds = recent?.until > Date.now() ? recent.ids : [];
      recent = null;
      const hindiAudio = !browser && voiceStatus().paidHindi;
      const result = browser ? { text: event.text.trim() } : await transcribeVoice({ file: { buffer: bytes, size: bytes.length, mimetype: mimeType },
        durationSeconds, tenantId: socket.user.tenantId, recentProductIds });
      sttMs = Date.now() - started;
      if (!active || generation !== captured || !socket.connected) return;
      socket.emit('voice:transcript', { type: 'transcript.final', utteranceId, text: result.text, mode });
      const fastBrowser = hindiAudio || browser && process.env.VOICE_FAST_BROWSER === 'true';
      const turn = utteranceId.slice(-8);
      let waitForProduct = false;
      traceTurn({ turn, heard: result.text.slice(0, 300), mode, sttMs: Date.now() - started, costUsd: result.actualCostUsd });
      let outcome = { status: 'no_action', message: 'मैं बात समझ नहीं पाया। बिल नहीं बदला। फिर बताइए।' };
      try {
        outcome = await serialized(`${socket.user.tenantId}:${socket.user.userId}:${counterId}`, async () => {
          const user = await currentSocketUser(socket.user);
          if (!user || !socketPermissions(user).includes(PERMISSIONS.POS_ACCESS))
            throw new Error('POS access changed. Sign in again.');
          if (!active || generation !== captured || !socket.connected) return null;
          const alternatives = browser && Array.isArray(event.alternatives) && event.alternatives.length <= 2 &&
            event.alternatives.every(value => typeof value === 'string' && value.length <= 80) ? event.alternatives : [];
          const suggestions = new Map();
          const interpretation = await understandVoiceUtterance({ tenantId: socket.user.tenantId,
            onInference: () => { llmCalls++; },
            actorId: socket.user.userId, counterId, sessionId, utteranceId, text: result.text, alternatives, fastBrowser,
            vocabulary: { ...vocabulary, suggestions } });
          if (!active || generation !== captured || !socket.connected) return null;
          traceTurn({ turn, decision: interpretation.status, action: interpretation.action?.kind,
            understood: interpretation.corrected, llmCalls,
            products: interpretation.action?.items?.map(i => i.productText), ms: Date.now() - started });
          if (interpretation.status === 'proposal') {
            const kind = interpretation.action?.kind;
            action = ['add_items', 'remove_item', 'set_item_quantity', 'undo_last_action', 'replace_item'].includes(kind) ? kind : 'other';
            const billingStart = Date.now();
            let applied;
            try {
              applied = await executeVoiceBilling({ tenantId: user.tenantId, user,
                method: 'POST', originalUrl: '/api/v1/pos/bills/voice' }, counterId, interpretation, utteranceId);
              status = applied.status;
            } finally { billingMs = Date.now() - billingStart; }
            if (!active || generation !== captured || !socket.connected) return null;
            // Only learn names and wording from committed additions. Keep them local to
            // this socket and invalidate on manual edits, undo or bill switch.
            const previous = vocabulary;
            vocabulary = null;
            const bill = applied.bill;
            if (applied.status === 'applied' && interpretation.action.kind === 'add_items' &&
                bill?.active && bill.status === 'open' && bill._id) {
              const billId = String(bill._id);
              const labels = previous?.billId === billId && previous.version === interpretation.context?.billVersion &&
                interpretation.context?.billId === billId ? previous.labels : new Map();
              for (const [label, entry] of suggestions) {
                if (labels.size >= 16) labels.delete(labels.keys().next().value);
                labels.set(label, entry);
              }
              vocabulary = { billId, version: bill.version, labels, additionFrame: interpretation.additionFrame };
            }
            if (applied.status === 'applied' && interpretation.corrected?.length)
              return { ...applied, message: 'समझा ' + interpretation.corrected.join(', ') + '। ' + applied.message };
            if (applied.finalized && interpretation.action.fullVoicePayment)
              return { ...applied, message: (interpretation.action.method === 'upi' ? 'यूपीआई' : 'कैश') +
                ' ₹' + interpretation.action.amountMinor / 100 + ' दर्ज हुआ। बिल तैयार है।' };
            return applied;
          }
          if (interpretation.status === 'clarify') {
            waitForProduct = interpretation.pending?.kind === 'missing_product';
            return { status: 'clarify', message: interpretation.question };
          }
          if (interpretation.status === 'duplicate') return { status: 'duplicate', message: 'Pehle hi sun liya.' };
          return { status: 'no_action', message: 'मैं बात समझ नहीं पाया। बिल नहीं बदला। फिर बताइए।' };
        });
      } catch (error) { outcome = { status: 'error', message: error.status ? error.message : 'Bill nahi badla. Phir se boliye.' }; }
      if (outcome) status = outcome.status;
      if (!outcome || !active || generation !== captured || !socket.connected) return;
      if (typeof outcome.message === 'string') outcome = { ...outcome, message: spokenHindi(outcome.message) };
      if (!browser && outcome.status === 'applied' && outcome.bill?.active && outcome.bill.status === 'open') {
        recent = { ids: outcome.bill.lines.slice(-3).reverse().map(line => String(line.productId)), until: Date.now() + 60_000 };
      }
      if (outcome.status === 'clarify') emitVoiceClarification(socket, utteranceId, outcome.message);
      socket.emit('voice:operation', { type: 'operation.result', utteranceId, transcript: result.text, ...outcome });
      traceTurn({ turn, status: outcome.status, message: outcome.message, ms: Date.now() - started });
      busy = false;
      if (hindiAudio) {
        socket.emit('voice:audio', { type: 'audio.response', utteranceId, text: outcome.message, audio: null, fallback: true });
        return;
      }
      if (fastBrowser && (waitForProduct || outcome.status === 'applied' && outcome.bill && !outcome.finalized)) {
        socket.emit('voice:audio', { type: 'audio.response', utteranceId, silent: true });
        return;
      }
      try {
        const audioReply = await synthesizeReply(outcome.message, requestController.signal);
        if (active && generation === captured && replyId === replySequence && socket.connected)
          socket.emit('voice:audio', { type: 'audio.response', utteranceId, text: outcome.message,
            mimeType: audioReply ? 'audio/mpeg' : null, audio: audioReply, fallback: !audioReply });
      } catch {
        if (active && generation === captured && replyId === replySequence && socket.connected)
          socket.emit('voice:audio', { type: 'audio.response', utteranceId, text: outcome.message, mimeType: null, fallback: true });
      }
    } catch (error) {
      status = error.status === 429 ? 'limited' : 'error';
      if (active && generation === captured && socket.connected)
        socket.emit('voice:error', { type: 'error', utteranceId,
          ...(error.status === 429 && error.resetAt ? { code: error.code, resetAt: error.resetAt } : {}),
          message: error.status ? error.message : 'Speech unavailable. Use manual POS.' });
    } finally {
      if (controller === requestController) { busy = false; controller = null; }
      // Only fixed labels and timings. Never log speech, IDs, products or bill data.
      if (process.env.NODE_ENV === 'production' && !browser && process.env.VOICE_PAID_HINDI === 'true') {
        const result = ['applied', 'clarify', 'duplicate', 'lookup', 'no_action', 'error', 'limited', 'cancelled'].includes(status) ? status : 'other';
        console.info(JSON.stringify({ event: 'voice_turn', action, result, sttMs, billingMs, llmCalls, serverMs: Date.now() - started }));
      }
    }
  });
  socket.on('disconnect', cancel);
}
