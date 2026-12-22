import { expect, test, vi } from 'vitest';
import { createVoiceCapture, encodeWav } from './voiceCapture';

test('Silero 16 kHz mono PCM is encoded as a valid bounded WAV utterance', () => {
  const bytes = encodeWav(new Float32Array([0, 1, -1]));
  const view = new DataView(bytes);
  expect(String.fromCharCode(...new Uint8Array(bytes.slice(0, 4)))).toBe('RIFF');
  expect(String.fromCharCode(...new Uint8Array(bytes.slice(8, 12)))).toBe('WAVE');
  expect(view.getUint32(24, true)).toBe(16000);
  expect(view.getUint32(40, true)).toBe(6);
  expect(view.getInt16(46, true)).toBe(32767);
});

test('a VAD initialization hang ends with an error and destroys a late instance', async () => {
  vi.useFakeTimers();
  const destroy = vi.fn();
  let finish;
  vi.stubGlobal('vad', { MicVAD: { new: () => new Promise((resolve) => { finish = resolve; }) } });
  try {
    const loading = createVoiceCapture({}, vi.fn());
    const failure = expect(loading).rejects.toThrow('Voice setup timed out.');
    await vi.advanceTimersByTimeAsync(4000);
    await failure;
    finish({ destroy });
    await Promise.resolve();
    expect(destroy).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
});

test('a stalled ONNX setup falls back to bounded local capture and emits speech', async () => {
  vi.useFakeTimers();
  let processor;
  const disconnect = vi.fn();
  const close = vi.fn().mockResolvedValue();
  class AudioContext {
    sampleRate = 16000;
    destination = {};
    createMediaStreamSource() { return { connect: vi.fn(), disconnect }; }
    createScriptProcessor() { processor = { connect: vi.fn(), disconnect }; return processor; }
    createGain() { return { gain: { value: 1 }, connect: vi.fn(), disconnect }; }
    close() { return close(); }
  }
  vi.stubGlobal('AudioContext', AudioContext);
  vi.stubGlobal('vad', { MicVAD: { new: () => new Promise(() => {}) } });
  const onSpeech = vi.fn();
  try {
    const starting = createVoiceCapture({}, onSpeech);
    await vi.advanceTimersByTimeAsync(4000);
    const capture = await starting;
    for (let i = 0; i < 5; i += 1) processor.onaudioprocess({ inputBuffer: {
      sampleRate: 16000, getChannelData: () => new Float32Array(4096).fill(0.2) } });
    for (let i = 0; i < 3; i += 1) processor.onaudioprocess({ inputBuffer: {
      sampleRate: 16000, getChannelData: () => new Float32Array(4096) } });
    expect(onSpeech).toHaveBeenCalledOnce();
    expect(onSpeech.mock.calls[0][1]).toBeGreaterThan(0.2);
    capture.destroy();
    expect(close).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledTimes(3);
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
});
test('the cashier VAD uses stronger speech thresholds to suppress short noise triggers', async () => {
  const start = vi.fn();
  const options = vi.fn().mockResolvedValue({ start, pause: vi.fn(), destroy: vi.fn() });
  vi.stubGlobal('vad', { MicVAD: { new: options } });
  try {
    await createVoiceCapture({}, vi.fn());
    expect(options).toHaveBeenCalledWith(expect.objectContaining({
      positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 192, redemptionMs: 832 }));
    expect(start).toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});
