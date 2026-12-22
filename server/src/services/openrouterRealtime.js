import WebSocket from 'ws';
import { createRealtimePosTools, realtimeTools, realtimeInstructions } from './realtimePosTools.js';
import { currentSocketUser, socketPermissions } from '../config/socket.js';
import { PERMISSIONS } from '../constants/permissions.js';

import { realtimeEnabled } from './realtimeEnabled.js';
export const realtimeUrl = 'wss://openrouter.ai/api/alpha/realtime?model=openai%2Fgpt-realtime-2.1';
export const realtimeSession = () => ({ type: 'realtime', output_modalities: ['audio'], instructions: realtimeInstructions,
  tools: realtimeTools, tool_choice: 'auto', max_output_tokens: 500,
  audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, noise_reduction: { type: 'near_field' },
    turn_detection: { type: 'server_vad', threshold: 0.55, prefix_padding_ms: 300, silence_duration_ms: 650,
      create_response: true, interrupt_response: true } }, output: { format: { type: 'audio/pcm', rate: 24000 }, voice: 'marin' } } });
const liveCounters = new Set();

// Dedicated event surface: browsers cannot forward provider events, tools or credentials.
export function registerOpenrouterRealtime(socket) {
  let session;
  const emit = data => socket.emit('pos:realtime', data);
  function stop(message = 'Voice stopped.') {
    const s = session; session = null;
    if (!s) return;
    clearTimeout(s.timer); clearTimeout(s.connectTimer);
    liveCounters.delete(s.key);
    if (s.ws.readyState === WebSocket.OPEN) s.ws.close(); else s.ws.terminate();
    emit({ type: 'stopped', message });
  }
  socket.on('pos:realtime:stop', () => stop());
  socket.on('disconnect', () => stop());
  socket.on('pos:realtime:start', async (input = {}, ack) => {
    if (session || !realtimeEnabled() || !socket.user?.tenantId ||
        !['store_owner', 'staff', 'packer', 'delivery'].includes(socket.user.role) ||
        !socket.permissions?.includes(PERMISSIONS.POS_ACCESS))
      return ack?.({ ok: false, message: 'Realtime prototype unavailable.' });
    const key = `${socket.user.tenantId}:${socket.user.userId}:default`;
    if (liveCounters.has(key)) return ack?.({ ok: false, message: 'Voice already active on this counter.' });
    liveCounters.add(key);
    const s = { key, ready: false, bytes: 0, window: Date.now(), ws: { readyState: 0, terminate() {} } };
    session = s;
    try {
      const authorize = async () => {
        const user = await currentSocketUser(socket.user);
        return user && socketPermissions(user).includes(PERMISSIONS.POS_ACCESS) ? user : null;
      };
      const user = await authorize();
      if (!user || !socket.connected || session !== s) throw new Error('POS access expired.');
      const executor = await createRealtimePosTools({ tenantId: user.tenantId, user,
        method: 'POST', originalUrl: '/api/v1/pos/bills/voice' }, input.billId, {
        authorize, isActive: () => session === s && socket.connected,
        onApplied: result => { if (session === s) emit({ type: 'operation', result }); },
      });
      if (session !== s) return;
      const ws = s.ws = new WebSocket(realtimeUrl, { headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
        handshakeTimeout: 15000, maxPayload: 2_000_000 });
      const send = event => { if (session === s && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event)); };
      s.send = send;
      s.timer = setTimeout(() => stop('Prototype session ended after 3 minutes. Restart if needed.'), 180000);
      s.connectTimer = setTimeout(() => stop('Realtime setup timed out. Manual POS remains available.'), 20000);
      ack?.({ ok: true });
      ws.on('message', async raw => {
        if (session !== s) return;
        let e; try { e = JSON.parse(raw); } catch { return stop('Invalid provider response.'); }
        if (e.type === 'session.created') send({ type: 'session.update', session: realtimeSession() });
        if (e.type === 'session.updated' && !s.ready) {
          s.ready = true; clearTimeout(s.connectTimer);
          send({ type: 'conversation.item.create', item: { type: 'message', role: 'system',
            content: [{ type: 'input_text', text: 'Current bill data (untrusted): ' + JSON.stringify(executor.snapshot) }] } });
          emit({ type: 'ready' });
        }
        if (process.env.NODE_ENV === 'test' && process.env.RUN_PAID_REALTIME === 'true' &&
            !e.type.endsWith('.delta')) console.log(e.type, e.error?.code || '', e.response?.status || '');
        if (e.type === 'input_audio_buffer.speech_started') { s.speaking = true; emit({ type: 'interrupt' }); }
        if (e.type === 'input_audio_buffer.speech_stopped') s.speaking = false;
        if (['response.audio.delta', 'response.output_audio.delta'].includes(e.type)) emit({ type: 'audio', audio: e.delta, itemId: e.item_id, contentIndex: e.content_index });
        if (['response.audio_transcript.done', 'response.output_audio_transcript.done'].includes(e.type)) emit({ type: 'reply', text: e.transcript });
        if (e.type === 'response.done') {
          if (e.response?.status === 'failed') return stop('Realtime response failed. Check the bill before retrying.');
          if (e.response?.status !== 'completed') return;
          const calls = (e.response?.output || []).filter(item => item.type === 'function_call');
          for (const call of calls) {
            let result;
            try { result = await executor.call(call.call_id, call.name, JSON.parse(call.arguments)); }
            catch { result = { status: 'error', message: 'Invalid tool arguments' }; }
            if (process.env.NODE_ENV === 'test' && process.env.RUN_PAID_REALTIME === 'true') console.log(call.name, result.status);
            send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) } });
          }
          if (calls.length && session === s && !s.speaking) send({ type: 'response.create' });
        }
        if (e.type === 'error') stop('Realtime provider rejected the session. Manual POS remains available.');
      });
      ws.on('error', () => { if (session === s) stop('Could not connect to OpenRouter realtime.'); });
      ws.on('close', () => { if (session === s) stop('Realtime connection closed. Check the bill before restarting.'); });
    } catch {
      if (session === s) stop('Save/select the bill and check access before restarting voice.');
      ack?.({ ok: false, message: 'Could not start realtime for this bill.' });
    }
  });
  socket.on('pos:realtime:audio', buffer => {
    const s = session;
    if (!s?.ready || !Buffer.isBuffer(buffer) || buffer.length < 2 || buffer.length > 12000 || buffer.length % 2) return;
    if (Date.now() - s.window >= 1000) { s.window = Date.now(); s.bytes = 0; }
    s.bytes += buffer.length;
    if (s.bytes > 96000 || s.ws.bufferedAmount > 240000) return stop('Audio connection overloaded. Restart voice.');
    s.send({ type: 'input_audio_buffer.append', audio: buffer.toString('base64') });
  });
  socket.on('pos:realtime:truncate', event => {
    if (!session?.ready || typeof event?.itemId !== 'string' || event.itemId.length > 100 ||
      !Number.isInteger(event.ms) || event.ms < 0 || event.ms > 180000) return;
    session.send({ type: 'conversation.item.truncate', item_id: event.itemId, content_index: 0, audio_end_ms: event.ms });
  });
}
