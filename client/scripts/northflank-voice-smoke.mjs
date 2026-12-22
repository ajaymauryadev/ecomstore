// Run against a disposable local Northflank image with a replica set.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';

const origin = 'http://127.0.0.1:' + Number(process.argv[2] || 8080);
const get = async (path, status = 200, headers = {}) => {
  const res = await fetch(origin + path, { headers });
  assert.equal(res.status, status, path);
  return res;
};
assert.equal((await (await get('/ready')).json()).status, 'ready');
assert.match((await get('/api/v1/pos/voice/status', 401)).headers.get('cache-control'), /no-store/);
await get('/vad/missing.wasm', 404);
const wasm = '/vad/ort-wasm-simd-threaded.wasm';
const encoding = { 'Accept-Encoding': 'gzip' };
const model = await get(wasm, 200, encoding);
assert.equal(model.headers.get('content-encoding'), 'gzip');
assert.equal(model.headers.get('content-type'), 'application/wasm');
assert.match(model.headers.get('cache-control'), /no-cache/);
assert.ok(await WebAssembly.validate(await model.arrayBuffer()));
await get(wasm, 304, { ...encoding, 'If-None-Match': model.headers.get('etag') });
const html = await (await get('/store/pos')).text();
const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
assert.match((await get(asset)).headers.get('cache-control'), /immutable/);

const browser = await chromium.launch({ channel: 'chrome', args: [
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
] });
const timeout = setTimeout(() => browser.close(), 25000);
try {
  const page = await browser.newPage();
  await page.goto(origin + '/vad/bundle.min.js.LICENSE.txt');
  // Playwright 1.55 leaves Chrome's new worklet target paused on attach.
  const session = await page.context().newCDPSession(page);
  session.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
    if (targetInfo.type === 'worklet') void session.send('Target.sendMessageToTarget', {
      sessionId, message: JSON.stringify({ id: 1, method: 'Runtime.runIfWaitingForDebugger' }),
    });
  });
  await session.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });
  await page.addScriptTag({ url: origin + '/vad/ort.wasm.min.js' });
  await page.addScriptTag({ url: origin + '/vad/bundle.min.js' });
  await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mic = await window.vad.MicVAD.new({
      getStream: async () => stream, model: 'v5', baseAssetPath: '/vad/', onnxWASMBasePath: '/vad/',
      ortConfig: ort => { ort.env.wasm.numThreads = 1; },
    });
    await mic.start();
    await mic.destroy();
    stream.getTracks().forEach(track => track.stop());
    await new Promise((resolve, reject) => {
      const socket = new WebSocket('/socket.io/?EIO=4&transport=websocket');
      const timer = setTimeout(() => reject(new Error('WebSocket timeout')), 5000);
      socket.onerror = () => reject(new Error('WebSocket failed'));
      socket.onmessage = event => {
        clearTimeout(timer);
        socket.close();
        if (event.data.startsWith('0{')) resolve();
        else reject(new Error('Missing Engine.IO handshake'));
      };
    });
  });
  console.log('Ready, auth, cache, VAD and WebSocket checks passed');
} finally {
  clearTimeout(timeout);
  await browser.close();
}
