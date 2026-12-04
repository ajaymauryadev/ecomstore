import { createServer, request as httpRequest } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect } from '@playwright/test';
import { test } from './storefront-fixture.js';

// Match the existing Caddy asset policy, using gzip on loopback. Count actual
// encoded HTTP bodies at the server, including service-worker install traffic.
test('records matched first install, warm revisit, CPU and offline chunk coverage', async ({ browser, storefront }) => {
  test.setTimeout(240_000);
  test.skip(process.env.STOREFRONT_PRODUCTION !== 'true');
  const dist = resolve(process.env.PHASE2_PREVIEW_DIST || 'dist');
  const rows = [];
  let traffic = [];
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname.startsWith('/api/') || pathname.startsWith('/socket.io')) {
      const upstream = httpRequest(`${storefront.origin}${req.url}`, { method: req.method, headers: { ...req.headers, host: new URL(storefront.origin).host } }, (reply) => {
        res.writeHead(reply.statusCode, reply.headers); reply.pipe(res);
      });
      upstream.on('error', () => { res.writeHead(502); res.end(); });
      req.pipe(upstream); return;
    }
    try {
      const file = pathname.startsWith('/assets/') || extname(pathname) ? pathname : '/index.html';
      let body = await readFile(resolve(dist, `.${file}`));
      if (pathname === '/sw.js') {
        // Identical benchmark-only observer for both builds. Measure the install
        // handler's own promise, separately from navigation/bootstrap/activation.
        const observer = `const listen = self.addEventListener.bind(self); self.addEventListener = (name, callback, ...options) => listen(name, name === 'install' ? (event) => { const start = performance.now(); const wait = event.waitUntil.bind(event); event.waitUntil = (work) => wait(Promise.resolve(work).then(async () => { const duration = performance.now() - start; for (const client of await self.clients.matchAll({includeUncontrolled:true})) client.postMessage({phase8InstallDurationMs:duration}); })); callback(event); } : callback, ...options);\n`;
        body = Buffer.concat([Buffer.from(observer), body]);
      }
      const type = ({ '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' })[extname(file)] || 'application/octet-stream';
      const encoded = /javascript|text|json|svg/.test(type) ? gzipSync(body) : body;
      const headers = { 'Content-Type': type, 'Content-Length': encoded.length, 'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', Vary: 'Accept-Encoding' };
      if (encoded !== body) headers['Content-Encoding'] = 'gzip';
      traffic.push({ path: pathname, bytes: encoded.length });
      res.writeHead(200, headers); res.end(encoded);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const sampleCount = Number(process.env.PHASE11_INSTALL_SAMPLES || 5);
    for (let sample = 0; sample < sampleCount; sample++) {
      traffic = [];
      const context = await browser.newContext({ viewport: { width: 1365, height: 768 } });
      await context.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ contentType: 'text/css', body: '' }));
      const page = await context.newPage();
      await page.addInitScript(() => {
        navigator.serviceWorker.addEventListener('message', ({ data }) => {
          if (typeof data?.phase8InstallDurationMs === 'number') window.phase8WorkerInstallMs = data.phase8InstallDurationMs;
        });
      });
      const cdp = await context.newCDPSession(page);
      await cdp.send('Performance.enable');
      try {
        const start = performance.now();
        await page.goto(`${origin}/login`);
        await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
        const headingMs = performance.now() - start;
        await page.evaluate(() => navigator.serviceWorker.ready);
        const installMs = performance.now() - start;
        await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
        await expect.poll(() => page.evaluate(() => typeof window.phase8WorkerInstallMs)).toBe('number');
        const workerInstallMs = await page.evaluate(() => window.phase8WorkerInstallMs);
        const firstTraffic = [...traffic];
        const cpu = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
        const initialJs = await page.evaluate(() => performance.getEntriesByType('resource')
          .filter((entry) => new URL(entry.name).pathname.endsWith('.js'))
          .map((entry) => ({ path: new URL(entry.name).pathname, bytes: entry.decodedBodySize, gzipBytes: entry.encodedBodySize })));
        const offline = await page.evaluate(async () => {
          const names = (await caches.keys()).filter((name) => name.startsWith('kirana-shell-'));
          const cache = await caches.open(names[0]);
          return (await cache.keys()).map((req) => new URL(req.url).pathname);
        });
        const worker = await readFile(resolve(dist, 'sw.js'), 'utf8');
        const precache = JSON.parse(worker.match(/const PRECACHE = (\[[^;]+\]);/)[1]);
        expect(new Set(offline)).toEqual(new Set(precache));
        traffic = [];
        const warmStart = performance.now();
        await page.reload();
        await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
        const warmMs = performance.now() - warmStart;
        const warmTraffic = [...traffic];
        await context.setOffline(true);
        await page.goto(`${origin}/register`); // never visited before installation
        await expect(page.getByRole('button', { name: /create/i })).toBeVisible();
        rows.push({ sample, headingMs, installMs, workerInstallMs, warmMs, scriptDurationMs: cpu.ScriptDuration * 1000, taskDurationMs: cpu.TaskDuration * 1000, initialJs, initialJsBytes: initialJs.reduce((n, r) => n + r.bytes, 0), initialJsGzipBytes: initialJs.reduce((n, r) => n + r.gzipBytes, 0), firstRequests: firstTraffic.length, firstBytes: firstTraffic.reduce((n, r) => n + r.bytes, 0), warmRequests: warmTraffic.length, warmBytes: warmTraffic.reduce((n, r) => n + r.bytes, 0), offlineAssets: offline.length, traffic: firstTraffic });
      } finally { await context.close(); }
    }
    const percentile = (key, p) => [...rows].map((r) => r[key]).sort((a, b) => a - b)[Math.ceil(rows.length * p) - 1];
    const summary = Object.fromEntries(['headingMs', 'installMs', 'workerInstallMs', 'warmMs', 'scriptDurationMs', 'taskDurationMs', 'initialJsBytes', 'initialJsGzipBytes', 'firstBytes', 'firstRequests', 'warmBytes'].map((key) => [key, { p50: percentile(key, .5), p95: percentile(key, .95) }]));
    await writeFile(process.env.PHASE8_METRICS || '../docs/performance/phase8/v2-browser-after.json', JSON.stringify({ conditions: `${sampleCount} fresh Chromium contexts; 1365x768; loopback gzip static server; immutable assets; no network/CPU throttle; empty external font CSS; local disposable API; encoded response bodies exclude headers; CPU is page only, excludes worker`, summary, rows }, null, 2));
  } finally { await new Promise((done) => server.close(done)); }
});
