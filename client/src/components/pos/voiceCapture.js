// Silero emits mono 16 kHz PCM. Encode it as WAV so the existing Groq adapter
// receives a provider-supported container without retaining source audio.
let vadLoader;
const loadScript = (src) => new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  script.onload = resolve;
  script.onerror = () => { script.remove(); reject(new Error(`Could not load ${src}`)); };
  document.head.append(script);
});

async function loadMicVAD() {
  if (window.vad?.MicVAD) return window.vad.MicVAD;
  if (!vadLoader) vadLoader = (async () => {
    // These local UMD bundles keep ONNX Runtime's dynamic WASM import outside
    // Vite's source transform. They load only after the cashier starts voice.
    if (!window.ort) await loadScript('/vad/ort.wasm.min.js');
    await loadScript('/vad/bundle.min.js');
    if (!window.vad?.MicVAD) throw new Error('Voice activity detector did not initialize.');
    return window.vad.MicVAD;
  })().catch((error) => { vadLoader = null; throw error; });
  return vadLoader;
}

export function encodeWav(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset, value) => { for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i)); };
  write(0, 'RIFF'); view.setUint32(4, buffer.byteLength - 8, true);
  write(8, 'WAVE'); write(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, samples.length * 2, true);
  samples.forEach((sample, index) => view.setInt16(44 + index * 2,
    Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true));
  return buffer;
}

// A small, local level detector keeps billing usable when the ONNX runtime
// cannot initialize on a particular browser or device. It never sends audio
// until a bounded speech segment ends.
function createLevelCapture(stream, onSpeech) {
  const context = new window.AudioContext();
  if (!context.createScriptProcessor || !context.createMediaStreamSource)
    throw new Error('Voice capture is unavailable on this device.');
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const silent = context.createGain();
  silent.gain.value = 0;
  let listening = true;
  let active = false;
  let speechMs = 0;
  let silenceMs = 0;
  let noise = 0.004;
  let chunks = [];
  let before = [];
  const clear = () => { active = false; speechMs = 0; silenceMs = 0; chunks = []; before = []; };
  const finish = () => {
    if (active && speechMs >= 160) {
      const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
      if (length >= 3200 && length <= 240000) {
        const samples = new Float32Array(length);
        let offset = 0;
        for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length; }
        onSpeech(encodeWav(samples), length / 16000);
      }
    }
    clear();
  };
  processor.onaudioprocess = (event) => {
    if (!listening) return;
    const input = event.inputBuffer.getChannelData(0);
    const rate = event.inputBuffer.sampleRate || context.sampleRate;
    const duration = input.length * 1000 / rate;
    let sum = 0;
    for (const sample of input) sum += sample * sample;
    const level = Math.sqrt(sum / input.length);
    const speech = level >= Math.max(0.012, noise * 3);
    if (!speech && !active) noise = noise * 0.95 + level * 0.05;
    const size = Math.round(input.length * 16000 / rate);
    const frame = new Float32Array(size);
    for (let i = 0; i < size; i += 1) frame[i] = input[Math.min(input.length - 1, Math.floor(i * rate / 16000))];
    if (!active) {
      before.push(frame);
      if (before.length > 4) before.shift();
      if (speech) { active = true; chunks = before; before = []; speechMs = duration; }
      return;
    }
    chunks.push(frame);
    if (speech) { speechMs += duration; silenceMs = 0; }
    else silenceMs += duration;
    if (silenceMs >= 650 || chunks.reduce((total, chunk) => total + chunk.length, 0) >= 240000) finish();
  };
  source.connect(processor); processor.connect(silent); silent.connect(context.destination);
  return { pause: () => { listening = false; clear(); }, resume: () => { listening = true; },
    destroy: () => { listening = false; clear(); processor.disconnect(); source.disconnect(); silent.disconnect();
      void context.close(); } };
}

export async function createVoiceCapture(stream, onSpeech) {
  const MicVAD = await loadMicVAD();
  let expired = false;
  let timeout;
  const setup = MicVAD.new({
    getStream: async () => stream,
    pauseStream: async () => {},
    resumeStream: async () => stream,
    baseAssetPath: '/vad/',
    onnxWASMBasePath: '/vad/',
    ortConfig: (ort) => { ort.env.wasm.numThreads = 1; ort.env.wasm.initTimeout = 15000; },
    model: 'v5',
    positiveSpeechThreshold: 0.5,
    negativeSpeechThreshold: 0.35,
    // Preserve short product names while rejecting bursts shorter than six v5 frames.
    minSpeechMs: 192,
    redemptionMs: 832,
    onSpeechEnd: (samples) => onSpeech(encodeWav(samples), samples.length / 16000),
  }).then((instance) => { if (expired) { instance.destroy(); return null; } return instance; });
  let vad;
  try {
    vad = await Promise.race([setup, new Promise((_resolve, reject) => {
      timeout = setTimeout(() => { expired = true; reject(new Error('Voice setup timed out.')); }, 4000);
    })]);
  } catch (error) {
    if (error.message !== 'Voice setup timed out.') throw error;
    if (typeof window.AudioContext !== 'function') throw error;
    return createLevelCapture(stream, onSpeech);
  } finally { clearTimeout(timeout); }
  await vad.start();
  return { pause: () => vad.pause(), resume: () => vad.start(), destroy: () => vad.destroy() };
}
