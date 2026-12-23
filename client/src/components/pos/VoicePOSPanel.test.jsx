import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import VoicePOSPanel from './VoicePOSPanel';

const state = vi.hoisted(() => ({ socket: null, connected: true, onSpeech: null, capture: null, refetch: vi.fn() }));
vi.mock('../../features/pos/posApi', () => ({
  useGetPOSVoiceStatusQuery: () => ({ data: { data: state.config }, refetch: state.refetch }),
}));
vi.mock('../../hooks/useSocket', () => ({ useSocket: () => state }));
vi.mock('./voiceCapture', () => ({ createVoiceCapture: async (_stream, onSpeech) => {
  state.onSpeech = onSpeech;
  state.capture = { pause: vi.fn(), resume: vi.fn(), destroy: vi.fn() };
  return state.capture;
} }));
let tracks;
const handlers = new Map();
const emitted = [];
beforeEach(() => {
  state.config = { ready: true };
  vi.useFakeTimers(); tracks = [{ stop: vi.fn() }];
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  vi.stubGlobal('AudioContext', class {});
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => tracks }) } });
  state.socket = { connected: true, on: (name, fn) => handlers.set(name, fn), off: (name) => handlers.delete(name),
    emit: (name, event, ack) => { emitted.push({ name, event }); ack?.({ ok: true }); } };
  state.connected = true; emitted.length = 0; handlers.clear();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
test('paid Hindi needs distinct consent and sends audio even with browser recognition available', async () => {
  state.config = { ready: true, paidHindi: true, browserStreaming: false };
  vi.stubGlobal('SpeechRecognition', class {});
  localStorage.setItem('test-router', 'yes');
  render(<VoicePOSPanel consentKey="test-router" />);
  const start = screen.getByRole('button', { name: 'Start voice billing' });
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Paid Hindi/));
  await act(async () => fireEvent.click(start));
  act(() => state.onSpeech(new ArrayBuffer(16000), 0.5));
  expect(emitted.at(-1).event).toMatchObject({ mimeType: 'audio/wav', durationSeconds: 0.5 });
  expect(emitted.at(-1).event.text).toBeUndefined();
});
test('Gemini POS audio uses a separate, accurately named consent', () => {
  state.config = { ready: true, paidHindi: true, provider: 'OpenRouter · Gemini 3 Flash' };
  localStorage.setItem('test-gemini:router-groq-hi', 'yes');
  render(<VoicePOSPanel consentKey="test-gemini" />);
  expect(screen.getByRole('button', { name: 'Start voice billing' })).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/OpenRouter से Gemini/));
  expect(screen.getByRole('button', { name: 'Start voice billing' })).toBeEnabled();
  expect(screen.getByText(/Gemini via OpenRouter/)).toBeVisible();
});
async function begin(props = {}) {
  const rendered = render(<VoicePOSPanel consentKey="phase04-test" {...props} />);
  const checkbox = screen.queryByRole('checkbox');
  if (checkbox) fireEvent.click(checkbox);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start voice billing' })));
  return rendered;
}
test('an overlong segment is explained without sending a billing utterance', async () => {
  const onOperationResult = vi.fn();
  await begin({ onOperationResult });
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 15.1));
  expect(emitted.filter(item => item.name === 'voice:utterance')).toHaveLength(0);
  expect(onOperationResult).toHaveBeenCalledWith({ status: 'error', message: 'एक बार में 15 सेकंड तक बोलिए।' });
});
test('one activation captures successive utterances, publishes committed operations and releases mic on stop', async () => {
  const onOperationResult = vi.fn();
  await begin({ onOperationResult });
  for (let n = 0; n < 2; n += 1) {
    await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
    const sent = emitted.filter((item) => item.name === 'voice:utterance');
    expect(sent).toHaveLength(n + 1);
    await act(async () => handlers.get('voice:transcript')?.({ type: 'transcript.final',
      utteranceId: sent[n].event.utteranceId, text: 'दो साबुन' }));
    await act(async () => handlers.get('voice:operation')?.({ type: 'operation.result', status: 'applied',
      utteranceId: sent[n].event.utteranceId, message: 'Jod diya.', bill: { _id: 'bill1' } }));
    expect(onOperationResult).toHaveBeenCalledTimes(n + 1);
    expect(onOperationResult).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'applied', bill: { _id: 'bill1' } }));
    await act(async () => handlers.get('voice:audio')?.({ type: 'audio.response',
      utteranceId: sent[n].event.utteranceId, text: 'सुना', fallback: true }));
  }
  fireEvent.click(screen.getByRole('button', { name: 'Stop voice billing' }));
  expect(tracks[0].stop).toHaveBeenCalledTimes(1);
  expect(state.capture.destroy).toHaveBeenCalled();
  expect(emitted.at(-1).event.action).toBe('stop');
});
test('shows the recognized words when a command needs repeating', async () => {
  await begin();
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  const sent = emitted.find((item) => item.name === 'voice:utterance');
  await act(async () => handlers.get('voice:transcript')?.({ type: 'transcript.final',
    utteranceId: sent.event.utteranceId, text: 'haldi 10 wala' }));
  await act(async () => handlers.get('voice:operation')?.({ type: 'operation.result', status: 'clarify',
    utteranceId: sent.event.utteranceId, message: 'Phir se boliye?' }));
  expect(screen.getByText(/Phir se boliye\? Heard: haldi 10 wala/)).toBeInTheDocument();
});
test('keeps capture paused while processing and reports a failed transcription after stopping', async () => {
  const onOperationResult = vi.fn();
  await begin({ onOperationResult });
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  expect(state.capture.pause).toHaveBeenCalled();
  expect(state.capture.resume).not.toHaveBeenCalled();
  const sent = emitted.find((item) => item.name === 'voice:utterance');
  await act(async () => handlers.get('voice:error')?.({ type: 'error', utteranceId: sent.event.utteranceId,
    message: 'No speech recognized.' }));
  expect(onOperationResult).toHaveBeenCalledWith(expect.objectContaining({ status: 'error',
    message: 'No speech recognized.' }));
  expect(state.capture.resume).toHaveBeenCalled();
});
test('spoken clarification stays visible after browser voice finishes', async () => {
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
  const hindiVoice = { lang: 'hi-IN', name: 'Hindi' };
  vi.stubGlobal('speechSynthesis', { getVoices: () => [{ lang: 'en-US' }, hindiVoice],
    speak: vi.fn((utterance) => utterance.onend?.()), cancel: vi.fn() });
  await begin();
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  const sent = emitted.find((item) => item.name === 'voice:utterance');
  await act(async () => handlers.get('voice:transcript')?.({ type: 'transcript.final',
    utteranceId: sent.event.utteranceId, text: '10 ka mircha' }));
  const question = '₹10 की लाल मिर्च या हरी मिर्च?';
  await act(async () => handlers.get('voice:operation')?.({ type: 'operation.result',
    status: 'clarify', utteranceId: sent.event.utteranceId, message: question }));
  await act(async () => handlers.get('voice:audio')?.({ type: 'audio.response',
    utteranceId: sent.event.utteranceId, text: question, fallback: true }));
  expect(speechSynthesis.speak).toHaveBeenCalledWith(expect.objectContaining({
    text: question, lang: 'hi-IN', voice: hindiVoice }));
  expect(screen.getByText(new RegExp(question.replace(/[?]/g, '\\?')))).toBeInTheDocument();
});

test('a quota error releases the mic until retry, stale errors cannot stop a new utterance', async () => {
  await begin();
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  const sent = emitted.find((item) => item.name === 'voice:utterance');
  const event = { type: 'error', code: 'speech_minute', message: 'Speech minute limit reached.',
    resetAt: Date.now() + 2000 };
  await act(async () => handlers.get('voice:error')({ ...event, utteranceId: 'old' }));
  expect(tracks[0].stop).not.toHaveBeenCalled();
  await act(async () => handlers.get('voice:error')({ ...event, utteranceId: sent.event.utteranceId }));
  expect(tracks[0].stop).toHaveBeenCalledOnce();
  expect(state.capture.destroy).toHaveBeenCalledOnce();
  expect(state.capture.resume).not.toHaveBeenCalled();
  expect(screen.getByText(/Speech minute limit reached.*Retry at/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Start voice billing' })).toBeDisabled();
  await act(async () => vi.advanceTimersByTime(2300));
  expect(state.refetch).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Start voice billing' })).toBeEnabled();
  expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledOnce();
});
test('permission denial and scope change do not send an utterance', async () => {
  navigator.mediaDevices.getUserMedia.mockRejectedValueOnce({ name: 'NotAllowedError' });
  const rendered = await begin({ scopeKey: 'a' });
  expect(screen.getByText(/permission denied/)).toBeInTheDocument();
  expect(emitted.filter((item) => item.name === 'voice:utterance')).toHaveLength(0);
  navigator.mediaDevices.getUserMedia.mockResolvedValueOnce({ getTracks: () => tracks });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Start voice billing' })));
  rendered.rerender(<VoicePOSPanel consentKey="phase04-test" scopeKey="b" />);
  expect(tracks[0].stop).toHaveBeenCalled();
});
test('pause and mute suppress capture until resumed, and stop clears the session', async () => {
  await begin();
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(state.capture.pause).toHaveBeenCalled();
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  expect(emitted.filter((item) => item.name === 'voice:utterance')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
  fireEvent.click(screen.getByRole('button', { name: 'Mute' }));
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  expect(emitted.filter((item) => item.name === 'voice:utterance')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  expect(emitted.filter((item) => item.name === 'voice:utterance')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Stop voice billing' }));
  expect(tracks[0].stop).toHaveBeenCalledTimes(1);
});

test('browser-only speech needs separate consent and never requests a second microphone', async () => {
  state.config = { ready: true, browserOnly: true, browserStreaming: true };
  localStorage.setItem('browser-provider', 'yes');
  let engine;
  vi.stubGlobal('SpeechRecognition', class {
    start() { engine = this; this.onstart(); }
    abort() {}
  });
  state.socket.emit = (name, event, ack) => {
    emitted.push({ name, event });
    ack?.({ ok: true, config: { sttMode: event.mode } });
  };
  render(<VoicePOSPanel consentKey="browser-provider" scopeKey="store-B" />);
  const start = screen.getByRole('button', { name: 'Start voice billing' });
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Allow Live Hindi/));
  expect(start).toBeEnabled();
  await act(async () => fireEvent.click(start));
  expect(engine.lang).toBe('hi-IN');
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  expect(emitted[0].event.mode).toBe('browser_stream');
});

test('unsupported browsers keep manual POS available instead of capturing server audio', () => {
  state.config = { ready: true, browserOnly: true, browserStreaming: true };
  vi.stubGlobal('SpeechRecognition', undefined);
  vi.stubGlobal('webkitSpeechRecognition', undefined);
  render(<VoicePOSPanel consentKey="unsupported-test" scopeKey="store-C" />);
  expect(screen.getByRole('button', { name: 'Start voice billing' })).toBeDisabled();
  expect(screen.getByText(/needs a supported browser/)).toBeVisible();
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
});

test('live mode needs explicit opt-in and disconnect discards an unfinished sale even during Groq cooldown', async () => {
  state.config = { ready: false, browserStreaming: true, resetAt: Date.now() + 50000, reason: 'Daily speech limit.' };
  let engine;
  const aborted = vi.fn();
  vi.stubGlobal('SpeechRecognition', class {
    start() { engine = this; this.onstart(); }
    abort() { aborted(); }
  });
  state.socket.emit = (name, event, ack) => {
    emitted.push({ name, event });
    ack?.({ ok: true, config: { sttMode: event.mode } });
  };
  const props = { consentKey: 'live-test', scopeKey: 'store-A' };
  const rendered = render(<VoicePOSPanel {...props} />);
  fireEvent.click(screen.getByLabelText('Allow speech processing for this sale.'));
  const start = screen.getByRole('button', { name: 'Start voice billing' });
  expect(start).toBeDisabled();
  fireEvent.click(screen.getByLabelText(/Live Hindi/));
  expect(start).toBeEnabled();
  fireEvent.click(start);
  expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  const results = [Object.assign([{ transcript: 'उधार' }], { isFinal: false })];
  act(() => engine.onresult({ results }));
  expect(screen.getByText(/सुन रहा हूँ/)).toBeVisible();
  state.connected = false;
  rendered.rerender(<VoicePOSPanel {...props} />);
  expect(aborted).toHaveBeenCalledOnce();
  results[0].isFinal = true;
  act(() => { engine.onresult({ results }); engine.onend(); });
  expect(emitted.filter(({ name }) => name === 'voice:utterance')).toHaveLength(0);
  expect(screen.getByText(/Connection lost/)).toBeVisible();
});

test('silent saved operation resumes immediately without speaking', async () => {
  vi.stubGlobal('speechSynthesis', { speak: vi.fn(), cancel: vi.fn() });
  await begin();
  await act(async () => state.onSpeech(new Uint8Array(1200).buffer, 1));
  const { utteranceId } = emitted.find(item => item.name === 'voice:utterance').event;
  await act(async () => handlers.get('voice:operation')({ type: 'operation.result', status: 'applied', utteranceId, message: 'Saved' }));
  await act(async () => handlers.get('voice:audio')({ type: 'audio.response', silent: true, utteranceId }));
  expect(state.capture.resume).toHaveBeenCalled();
  expect(speechSynthesis.speak).not.toHaveBeenCalled();
});
