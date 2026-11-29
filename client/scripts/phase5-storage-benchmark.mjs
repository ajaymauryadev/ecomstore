// Real Chromium IndexedDB measurements on an isolated origin. No app/API/DB login.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const output = process.argv[2];
assert.ok(output, 'Supply an evidence JSON path.');
const checkpointSource = process.argv[3] ? await readFile(process.argv[3], 'utf8') : null;
const measuredSource = checkpointSource ?? await readFile('src/offline/storage.js', 'utf8');
let storageSourceLoads = 0;
const server = await createServer({ configFile: false, server: { host: '127.0.0.1', port: 0 }, plugins: [{
  name: 'phase5-isolated-harness', enforce: 'pre',
  load(id) {
    if (id.replaceAll('\\', '/').endsWith('/src/offline/storage.js')) {
      storageSourceLoads++;
      return measuredSource;
    }
  },
  configureServer(server) {
    server.middlewares.use('/__phase5_storage', (_req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><title>Disposable storage fixture</title><script type="module">window.fixtureStorage = await import("/src/offline/storage.js");</script>');
    });
  },
}] });
let browser;
try {
  await server.listen();
  browser = await chromium.launch();
  const samples = [];
  for (let sample = 0; sample < 5; sample++) {
    const context = await browser.newContext({ viewport: { width: 1365, height: 768 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    try {
      await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/__phase5_storage');
      await page.waitForFunction(() => Boolean(window.fixtureStorage));
      await cdp.send('HeapProfiler.collectGarbage');
      const heapBefore = (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'JSHeapUsedSize').value;
      const data = await page.evaluate(async () => {
        const { businessSnapshot, savedStorage } = window.fixtureStorage;
        const queries = Object.fromEntries(Array.from({ length: 240 }, (_, i) => [`filter-${i}`, {
          endpointName: 'getPublicProducts', originalArgs: { page: i },
          data: Array.from({ length: 100 }, (_, j) => ({ id: j, name: 'Rice', description: 'x'.repeat(200) })),
          fulfilledTimeStamp: 1000 + i, requestId: String(i), status: 'fulfilled',
        }]));
        window.phase5FixtureState = { auth: {}, api: { queries, provided: { tags: {}, keys: {} } } };
        const draft = { '/store/pos:cart': [{ productId: 'fixture', qty: 2 }] };
        const intent = { id: 'fixture-op', account: 'fixture-scope', kind: 'packing', status: 'pending' };
        await savedStorage.put('drafts', 'fixture-scope', draft);
        await savedStorage.put('outbox', intent.id, intent);
        const snapshot = businessSnapshot(window.phase5FixtureState);
        // Warm module, storage and immutable-entry cache equally in both arms.
        await savedStorage.put('snapshots', 'fixture-scope', snapshot);
        await savedStorage.get('snapshots', 'fixture-scope');
        const prep = [], write = [], read = [];
        for (let i = 0; i < 7; i++) {
          let started = performance.now();
          const value = businessSnapshot(window.phase5FixtureState);
          prep.push(performance.now() - started);
          started = performance.now();
          await savedStorage.put('snapshots', 'fixture-scope', value);
          write.push(performance.now() - started);
          started = performance.now();
          const restored = await savedStorage.get('snapshots', 'fixture-scope');
          read.push(performance.now() - started);
          if (Object.keys(restored.queries).length !== 240) throw new Error('Lost retained filter');
        }
        const estimate = await navigator.storage.estimate();
        return { prep, write, read, serializedUTF16Bytes: JSON.stringify(snapshot).length * 2,
          usageEstimate: estimate.usage, indexedDBUsageEstimate: estimate.usageDetails?.indexedDB ?? null,
          draftPreserved: JSON.stringify(await savedStorage.get('drafts', 'fixture-scope')) === JSON.stringify(draft),
          outboxPreserved: JSON.stringify(await savedStorage.get('outbox', intent.id)) === JSON.stringify(intent) };
      });
      await context.setOffline(true);
      data.offlineHits = await page.evaluate(async () => Object.keys((await window.fixtureStorage.savedStorage.get('snapshots', 'fixture-scope')).queries).length);
      await cdp.send('HeapProfiler.collectGarbage');
      const heapAfter = (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'JSHeapUsedSize').value;
      assert.equal(data.offlineHits, 240);
      assert.ok(data.draftPreserved && data.outboxPreserved);
      samples.push({ ...data, heapBefore, heapAfter, retainedHeapDelta: heapAfter - heapBefore });
    } finally { await context.close(); }
  }
  const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
  const stats = Object.fromEntries(['prep', 'write', 'read'].map(key => {
    const values = samples.flatMap(sample => sample[key]);
    return [key, { n: values.length, p50: percentile(values, .5), p95: percentile(values, .95) }];
  }));
  assert.ok(storageSourceLoads > 0, 'Benchmark must execute the selected source through the fixture module loader.');
  await writeFile(output, JSON.stringify({ source: { sha256: createHash('sha256').update(measuredSource).digest('hex'), loaded: storageSourceLoads, checkpoint: Boolean(checkpointSource) }, conditions: { chromium: browser.version(), node: process.version, contexts: 5, keys: 240, rowsPerKey: 100, measuredPassesPerContext: 7, warmupPasses: 1, network: 'loopback module load, no API; offline restore', serviceWorkers: 'blocked', viewport: '1365x768', heapMethod: 'CDP JSHeapUsedSize after forced GC; includes retained fixture state' }, samples, stats }, null, 2));
} finally { await browser?.close(); await server.close(); }
