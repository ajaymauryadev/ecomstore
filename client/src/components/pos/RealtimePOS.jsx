import { useEffect, useRef, useState } from 'react';
import { useSocket } from '../../hooks/useSocket';
import { useGetPOSVoiceStatusQuery } from '../../features/pos/posApi';

export function RealtimeChoice({ selected, onChange, busy }) {
  const { data } = useGetPOSVoiceStatusQuery();
  if (!data?.data?.realtimePrototype && !selected) return null;
  return <label className="flex items-center gap-2 text-sm">
    <input type="checkbox" checked={selected} disabled={busy} onChange={e => onChange(e.target.checked)} />
    OpenRouter Realtime · paid · share mic, items &amp; bill lines for 3 min
  </label>;
}

export default function RealtimePOS({ billId, disabled, onControlState, onOperationResult }) {
  const { socket, connected } = useSocket();
  const session = useRef(null);
  const result = useRef(onOperationResult);
  result.current = onOperationResult;
  const [status, setStatus] = useState('idle');
  const [message, setMessage] = useState('');
  const enabled = status !== 'idle' || Boolean(connected && !disabled);
  useEffect(() => { onControlState({ status, enabled }); }, [status, enabled, onControlState]);
  useEffect(() => {
    if (!connected) session.current?.stop('Connection lost. Check the bill before restarting.');
    return () => session.current?.stop();
  }, [socket, connected]);
  useEffect(() => {
    const s = session.current;
    if (s && (disabled || s.billId !== billId)) s.stop('Bill changed. Restart voice.');
  }, [billId, disabled]);

  const start = async () => {
    if (session.current || !enabled) return;
    const s = { billId, players: new Set(), next: 0 };
    session.current = s;
    const interrupt = () => {
      for (const player of s.players) player.stop();
      s.players.clear();
      s.next = 0;
    };
    const receive = event => {
      if (session.current !== s) return;
      if (event.type === 'stopped') return s.stop(event.message, false);
      if (event.type === 'operation') {
        s.billId = String(event.result.bill._id);
        result.current(event.result);
      }
      if (event.type === 'ready') { s.ready = true; setStatus('listening'); }
      if (event.type === 'reply') setMessage(event.text);
      if (event.type === 'interrupt') {
        if (s.players.size && s.itemId) socket.emit('pos:realtime:truncate', {
          itemId: s.itemId, ms: Math.max(0, Math.floor((s.ctx.currentTime - s.begin) * 1000)),
        });
        interrupt();
      }
      if (event.type === 'audio') {
        const bytes = Uint8Array.from(atob(event.audio), ch => ch.charCodeAt(0));
        const samples = new Int16Array(bytes.buffer);
        const buffer = s.ctx.createBuffer(1, samples.length, 24000);
        buffer.copyToChannel(Float32Array.from(samples, n => n / 32768), 0);
        const player = s.ctx.createBufferSource();
        player.buffer = buffer;
        player.connect(s.ctx.destination);
        s.next = Math.max(s.ctx.currentTime, s.next);
        if (s.itemId !== event.itemId) { s.itemId = event.itemId; s.begin = s.next; }
        s.players.add(player);
        player.onended = () => s.players.delete(player);
        player.start(s.next);
        s.next += buffer.duration;
      }
    };
    s.stop = (reason = '', notify = true) => {
      if (session.current !== s) return;
      session.current = null;
      socket.off('pos:realtime', receive);
      if (notify && socket.connected && s.started) socket.emit('pos:realtime:stop');
      interrupt();
      s.stream?.getTracks().forEach(track => track.stop());
      s.processor?.disconnect();
      void s.ctx?.close();
      setStatus('idle');
      setMessage(reason);
    };
    setStatus('starting');
    setMessage('');
    try {
      const ctx = s.ctx = new AudioContext({ sampleRate: 24000 });
      await ctx.resume();
      if (ctx.sampleRate !== 24000) throw new Error();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true,
      } });
      if (session.current !== s) return stream.getTracks().forEach(track => track.stop());
      s.stream = stream;
      const processor = s.processor = ctx.createScriptProcessor(2048, 1, 1);
      ctx.createMediaStreamSource(stream).connect(processor);
      processor.connect(ctx.destination);
      processor.onaudioprocess = e => {
        if (session.current !== s || !s.ready || !socket.connected) return;
        const samples = e.inputBuffer.getChannelData(0);
        socket.volatile.emit('pos:realtime:audio', Int16Array.from(samples,
          x => Math.round(Math.max(-1, Math.min(1, x)) * 32767)).buffer);
      };
      socket.on('pos:realtime', receive);
      s.started = true;
      socket.timeout(25000).emit('pos:realtime:start', { billId }, (err, ack) => {
        if (err || !ack?.ok) s.stop(ack?.message || 'Realtime unavailable.');
      });
    } catch { s.stop('Microphone or audio setup failed. Check browser permissions.'); }
  };
  return <>
    <span className="pos-voice-state">{status}</span>
    <button className="btn-primary pos-voice-toggle" type="button" disabled={!enabled}
      onClick={() => session.current ? session.current.stop() : start()}>
      {status === 'idle' ? 'Start realtime' : 'Stop realtime'}
    </button>
    {message && <div className="pos-voice-message" role="status">{message}</div>}
  </>;
}
