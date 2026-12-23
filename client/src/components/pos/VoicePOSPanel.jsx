import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Pause, Play, Square, VolumeX } from 'lucide-react';
import { useGetPOSVoiceStatusQuery } from '../../features/pos/posApi';
import { useSocket } from '../../hooks/useSocket';
import { createVoiceCapture } from './voiceCapture';
import { browserRecognizer, createBrowserSpeech } from './browserSpeech';

const consentSaved = (key) => { try { return localStorage.getItem(key) === 'yes'; } catch { return false; } };
const voiceSessionId = (key) => {
  try {
    const saved = sessionStorage.getItem(key);
    if (saved) return saved;
    const created = crypto.randomUUID(); sessionStorage.setItem(key, created); return created;
  } catch { return crypto.randomUUID(); }
};

const stopAudio = (s) => {
  if (s?.replyTimer) clearTimeout(s.replyTimer);
  if (s) s.replyTimer = null;
  s.player?.pause();
  s.finishPlayback?.();
  s.finishPlayback = null;
  if (s.audioUrl) URL.revokeObjectURL(s.audioUrl);
  s.player = null; s.audioUrl = null; s.playing = false;
  window.speechSynthesis?.cancel();
};
const release = (s) => {
  if (!s) return;
  clearTimeout(s.startTimer);
  s.capture?.destroy();
  s.stream?.getTracks().forEach((track) => track.stop());
  stopAudio(s);
};

export default function VoicePOSPanel({ disabled, products, consentKey, scopeKey, onOperationResult, onControlState, externalFeedback = false }) {
  const { data, refetch } = useGetPOSVoiceStatusQuery(undefined, { refetchOnMountOrArgChange: true });
  const { socket, connected } = useSocket();
  const [limits, setLimits] = useState({});
  const [optedIn, setLive] = useState(false);
  const browserOnly = data?.data?.browserOnly === true;
  const paidHindi = data?.data?.paidHindi === true;
  const paidProvider = data?.data?.provider?.includes('Gemini') ? 'Gemini' : 'Groq';
  const live = !paidHindi && (browserOnly || optedIn);
  const canStream = data?.data?.browserStreaming && window.isSecureContext && Boolean(browserRecognizer());
  const provider = live ? 'browser' : 'audio';
  const limit = limits[provider] || (!live && data?.data);
  const resetAt = limit?.resetAt;
  const ready = Boolean(live ? canStream : data?.data?.ready) && !resetAt;
  useEffect(() => {
    if (!resetAt) return undefined;
    const timer = setTimeout(() => {
      setLimits((current) => ({ ...current, [provider]: null }));
      setMessage('');
      refetch();
    }, Math.max(0, resetAt - Date.now()) + 250);
    return () => clearTimeout(timer);
  }, [refetch, resetAt, provider]);
  const permissionKey = paidHindi ? consentKey + ':router-' + paidProvider.toLowerCase() + '-hi' :
    browserOnly ? consentKey + ':browser-catalog' : consentKey;
  const [grantedKey, setGrantedKey] = useState(null);
  const consent = grantedKey === permissionKey;
  const [status, setStatus] = useState('idle');
  const [message, setMessage] = useState('');
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const session = useRef(null);
  const sequence = useRef(0);
  const catalog = useRef(products);
  catalog.current = products;
  const operationHandler = useRef(onOperationResult);
  operationHandler.current = onOperationResult;
  useEffect(() => { setGrantedKey(consentSaved(permissionKey) ? permissionKey : null); }, [permissionKey]);
  useEffect(() => { onControlState?.({ status, enabled: ready && consent && (!disabled || status !== 'idle') }); },
    [status, ready, consent, disabled, onControlState]);

  const stop = useCallback(() => {
    sequence.current += 1;
    const s = session.current; session.current = null;
    s?.socket.emit('voice:session', { action: 'stop' });
    mutedRef.current = false; setMuted(false);
    release(s); setStatus('idle'); setMessage('');
  }, []);
  useEffect(() => {
    setLive(false); setLimits({}); setStatus('idle'); setMessage('');
    mutedRef.current = false; setMuted(false);
  }, [permissionKey, scopeKey]);
  useEffect(() => () => {
    sequence.current += 1;
    const s = session.current; session.current = null;
    s?.socket.emit('voice:session', { action: 'stop' });
    release(s);
  // Session is scoped to this POS mount and bill.
  }, [permissionKey, scopeKey]);
  useEffect(() => {
    const s = session.current;
    if (!s) return;
    if (s.live && (!connected || socket !== s.socket)) {
      stop(); setMessage('Connection lost. Restart Live Hindi when connected.'); return;
    }
    if (socket && s.socket !== socket) { s.socket = socket; s.capture?.pause(); setStatus('reconnecting'); return; }
    if (!connected) {
      s.capture?.pause();
      s.pending = false;
      setStatus('reconnecting'); setMessage('Connection lost. Use manual POS while reconnecting.');
    } else if (status === 'reconnecting') {
      socket.emit('voice:session', { action: 'resume', sessionId: s.sessionId }, (ack) => {
        if (session.current !== s) return;
        if (ack?.ok) s.capture?.resume();
        setStatus(ack?.ok ? 'listening' : 'paused');
        setMessage(ack?.ok ? 'Microphone on.' : ack?.error || 'Speech unavailable.');
      });
    }
  }, [connected, socket, status, stop]);
  useEffect(() => {
    if (!socket) return undefined;
    const final = (event) => {
      const s = session.current;
      if (event.type !== 'transcript.final' || !s?.ids.has(event.utteranceId)) return;
      s.ids.delete(event.utteranceId);
      if (event.utteranceId === s.latestId) s.lastTranscript = event.text;
      setMessage('Heard: ' + event.text);
    };
    const operation = (event) => {
      const s = session.current;
      if (event.type !== 'operation.result' || !s || event.utteranceId !== s.latestId) return;
      s.pending = false;
      const transcript = event.transcript || s.lastTranscript || '';
      setMessage(externalFeedback ? '' : event.status === 'applied' || !transcript ? event.message :
        `${event.message} Heard: ${transcript}`);
      operationHandler.current?.({ ...event, transcript });
      s.replyTimer = setTimeout(() => {
        if (session.current !== s || s.paused || mutedRef.current || s.playing) return;
        s.replyTimer = null; setStatus(s.live ? 'starting' : 'listening'); s.capture?.resume();
      }, 15000);
    };
    const clarification = (event) => {
      if (event.type === 'clarification' && session.current) setMessage(event.message);
    };
    const error = (event) => {
      const s = session.current;
      if (!s || event.type !== 'error' || event.utteranceId !== s.latestId) return;
      s.ids.delete(event.utteranceId);
      s.pending = false;
      if (event.resetAt) {
        stop();
        setLimits((current) => ({ ...current, [s.live ? 'browser' : 'audio']: event }));
      } else if (!s.paused && !mutedRef.current) {
        setStatus(s.live ? 'starting' : 'listening');
        s.capture?.resume();
      } else setStatus('paused');
      setMessage(externalFeedback ? '' : event.message);
      operationHandler.current?.({ ...event, status: 'error' });
    };
    const audio = async (event) => {
      const s = session.current;
      if (!s || event.type !== 'audio.response' || event.utteranceId !== s.latestId || s.pending) return;
      if (event.silent) {
        clearTimeout(s.replyTimer);
        if (!s.paused && !mutedRef.current) {
          setStatus(s.live ? 'starting' : 'listening');
          s.capture?.resume();
        }
        return;
      }
      s.pending = false; s.capture?.pause(); stopAudio(s); s.playing = true; setStatus('speaking');
      try {
        if (event.audio) {
          s.audioUrl = URL.createObjectURL(new Blob([event.audio], { type: event.mimeType }));
          s.player = new Audio(s.audioUrl);
          await s.player.play();
          await new Promise((resolve) => { s.finishPlayback = resolve; s.player.onended = resolve; s.player.onerror = resolve; });
        } else if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
          const utterance = new SpeechSynthesisUtterance(event.text);
          utterance.lang = 'hi-IN';
          utterance.voice = speechSynthesis.getVoices?.().find((voice) => voice.lang?.toLowerCase().startsWith('hi')) || null;
          await new Promise((resolve) => { s.finishPlayback = resolve; utterance.onend = resolve;
            utterance.onerror = resolve; speechSynthesis.speak(utterance); });
        } else setMessage('Audio playback unavailable. Use manual POS.');
      } catch { setMessage('Audio playback unavailable. Use manual POS.'); }
      finally { if (session.current === s) { stopAudio(s);
        setStatus(s.paused ? 'paused' : mutedRef.current ? 'muted' : s.live ? 'starting' : 'listening');
        if (!s.paused && !mutedRef.current) s.capture?.resume(); } }
    };
    socket.on('voice:transcript', final); socket.on('voice:operation', operation);
    socket.on('voice:clarification', clarification);
    socket.on('voice:error', error); socket.on('voice:audio', audio);
    return () => { socket.off('voice:transcript', final); socket.off('voice:operation', operation);
      socket.off('voice:clarification', clarification);
      socket.off('voice:error', error); socket.off('voice:audio', audio); };
  }, [socket, stop, externalFeedback]);

  const start = async () => {
    if (!ready || !consent || disabled || session.current || status === 'starting') return;
    if (!window.isSecureContext || (!live && (!navigator.mediaDevices?.getUserMedia || !window.AudioContext))) {
      setMessage('Secure microphone capture unsupported. Use manual POS.'); return;
    }
    if (!connected || !socket) { setMessage('Speech connection unavailable. Use manual POS.'); return; }
    const id = ++sequence.current;
    setStatus('starting');
    let stream;
    try {
      if (!live) stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true,
        noiseSuppression: true, autoGainControl: true } });
      if (id !== sequence.current) { stream?.getTracks().forEach((track) => track.stop()); return; }
      const s = { socket, stream, live, sessionId: voiceSessionId(`pos-voice-session:${scopeKey}`),
        ids: new Set(), pending: false, paused: false, playing: false };
      session.current = s;
      const submit = (payload) => {
        if (session.current !== s || s.paused || mutedRef.current || s.playing || s.pending || !s.socket.connected) return;
        s.pending = true;
        s.capture?.pause();
        const utteranceId = crypto.randomUUID(); s.latestId = utteranceId; s.lastTranscript = '';
        s.ids.add(utteranceId);
        setStatus('processing');
        s.socket.emit('voice:utterance', { utteranceId, ...payload }, (ack) => {
          if (!ack?.ok && session.current === s && s.latestId === utteranceId) { s.pending = false; s.ids.delete(utteranceId);
            if (s.live) stop();
            else if (!s.paused && !mutedRef.current) { s.capture?.resume(); setStatus('listening'); }
            setMessage(externalFeedback ? '' : ack?.error || 'Speech unavailable.');
            operationHandler.current?.({ status: 'error', message: ack?.error || 'Speech unavailable.' }); }
        });
      };
      s.capture = live ? createBrowserSpeech({
        getProducts: () => catalog.current,
        onListening: () => { setStatus('listening'); setMessage('Live Hindi'); },
        onPreview: (text) => setMessage(text ? `सुन रहा हूँ… ${text}` : 'Live Hindi'),
        onFinal: (text, alternatives) => submit({ type: 'transcript.final', text, sessionId: s.sessionId,
          ...(alternatives?.length && { alternatives }) }),
        onFailure: (reason) => { stop(); setMessage(reason); },
      }) : await createVoiceCapture(stream, (audio, durationSeconds) => {
        if (durationSeconds > 15 || audio.byteLength > 2_000_000) {
          const message = 'एक बार में 15 सेकंड तक बोलिए।';
          setMessage(message); operationHandler.current?.({ status: 'error', message });
        } else if (durationSeconds >= 0.2) submit({ audio, mimeType: 'audio/wav', durationSeconds });
      });
      if (id !== sequence.current) { release(s); return; }
      if (live) s.startTimer = setTimeout(() => {
        if (session.current === s) { stop(); setMessage('Live Hindi could not connect. Try again.'); }
      }, 10000);
      socket.emit('voice:session', { action: 'start', sessionId: s.sessionId, ...(live && { mode: 'browser_stream' }) }, (ack) => {
        if (session.current !== s) return;
        clearTimeout(s.startTimer);
        if (!ack?.ok) { stop(); setMessage(ack?.error || 'Speech unavailable.'); return; }
        if (live) {
          if (ack.config?.sttMode !== 'browser_stream') { stop(); setMessage('Live Hindi unavailable.'); return; }
          if (!s.paused && !mutedRef.current) s.capture.resume();
          return;
        }
        setStatus('listening'); setMessage('Microphone on. Speak naturally.');
      });
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (session.current) { release(session.current); session.current = null; }
      if (id === sequence.current) { setStatus('idle'); setMessage(error?.name === 'NotAllowedError' ?
        'Microphone permission denied. Use manual POS.' : error?.message === 'Voice setup timed out.' ?
          'Voice setup timed out. Retry or use manual POS.' : 'Microphone unavailable. Use manual POS.'); }
    }
  };
  const pause = () => {
    const s = session.current; if (!s) return;
    s.paused = !s.paused;
    if (s.paused) s.capture?.pause();
    stopAudio(s);
    socket.emit('voice:session', { action: s.paused ? 'pause' : 'resume', sessionId: s.sessionId });
    setStatus(s.paused ? 'paused' : mutedRef.current ? 'muted' : s.live ? 'starting' : 'listening');
    if (s.live) setMessage(s.paused ? 'Live Hindi paused.' : 'Live Hindi');
    if (!s.paused && !mutedRef.current && !s.pending) s.capture?.resume();
  };
  return <div className="pos-voice-controls" data-ready={ready} aria-label="Voice command">
    {paidHindi && consent && <span className="text-xs">Hindi · {paidProvider} via OpenRouter · Paid</span>}
    {!consent && (!browserOnly || canStream) && <label className="text-xs text-slate-400"><input type="checkbox" checked={false} onChange={() => {
      try { localStorage.setItem(permissionKey, 'yes'); } catch { /* Page consent only. */ }
      setGrantedKey(permissionKey);
    }} /> {paidHindi ? `Paid Hindi · आवाज़ और सामान के नाम OpenRouter से ${paidProvider} को भेजें।` :
      browserOnly ? 'Allow Live Hindi. Your browser may send audio and product names to its speech service.' :
      'Allow speech processing for this sale.'}</label>}
    <button type="button" className="btn-primary pos-voice-toggle"
      aria-label={session.current ? 'Stop voice billing' : 'Start voice billing'} aria-pressed={Boolean(session.current)}
      disabled={!session.current && (!ready || !consent || disabled || status === 'starting')} onClick={session.current ? stop : start}>
      {session.current ? <><Square size={14} fill="currentColor" /> Stop voice</> : <><Mic size={17} /> Start voice</>}</button>
    {canStream && !browserOnly && !session.current && <label className="text-xs"><input type="checkbox" checked={live}
      disabled={status === 'starting'} onChange={(event) => { setLive(event.target.checked); setMessage(''); }} />
      {' '}Live Hindi · Your browser may send audio and product names to its speech service.</label>}
    {session.current && <div className="pos-voice-actions">
      <button type="button" className="btn-secondary" title={status === 'paused' ? 'Resume' : 'Pause'}
        aria-label={status === 'paused' ? 'Resume' : 'Pause'} disabled={status === 'processing' || status === 'starting'} onClick={pause}>
        {status === 'paused' ? <Play size={17} /> : <Pause size={17} />}
      </button>
      <button type="button" className="btn-secondary" title={muted ? 'Unmute' : 'Mute'}
        aria-label={muted ? 'Unmute' : 'Mute'} disabled={status === 'starting'} onClick={() => { mutedRef.current = !muted; setMuted(!muted);
        const s = session.current;
        if (!muted) { s?.capture?.pause(); if (s?.live) setMessage('Microphone muted.'); }
        else if (s && !s.paused && !s.pending && !s.playing) { setStatus(s.live ? 'starting' : 'listening'); s.capture?.resume(); } }}>
        {muted ? <Mic size={17} /> : <MicOff size={17} />}</button>
    {status === 'speaking' && <button type="button" className="btn-secondary" aria-label="Interrupt reply" title="Interrupt reply" onClick={() => {
      const s = session.current; if (s) {
        stopAudio(s);
        setStatus(s.live && !mutedRef.current ? 'starting' : 'listening');
        if (!s.paused && !mutedRef.current) s.capture?.resume();
      }
    }}><VolumeX size={17} /></button>}</div>}
    <strong className="pos-voice-state">{!ready ? 'Voice unavailable' : muted && status === 'listening' ? 'muted' : status}</strong>
    {(!externalFeedback || resetAt || !ready || (message && message !== 'Live Hindi')) &&
    <span aria-live="polite" data-feedback={message ? true : undefined} className={`pos-voice-message${live || resetAt ? ' pos-voice-visible' : ''}`}>{resetAt ?
      `${limit.message || limit.reason} Retry at ${new Date(resetAt).toLocaleString()}.` :
      message || (browserOnly && !canStream ? 'Live Hindi needs a supported browser and a secure connection. Manual POS is available.' :
      live ? 'Live Hindi · Only final words update the bill.' : !ready ? 'Voice unavailable. Use manual POS.' :
      'Speak naturally. Browser voice may be used for replies.')}</span>}
  </div>;
}
